use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

mod search;
mod attachment_stages;
pub(crate) mod agent_action;
pub(crate) use attachment_stages::AdoptedComposerMessage;

use messaging_core::attachment::{
    upload_commitment_fields, validate_chat_attachment_transfer_record,
    validate_chat_encrypted_object_descriptor, AttachmentTransferRecord,
    AttachmentTransferRepository,
};
use messaging_core::contracts::CryptoEndpoint;
use messaging_core::contracts::{
    ActorReadReceiveCommit, CommandResultDisposition, CommandResultReceiveCommit,
    CommandStatusProjection, ConversationAuthorityMemberProjection, ConversationMessageProjection,
    ConversationMutation as CoreConversationMutation,
    ConversationMutationReceiveCommit as CoreConversationMutationReceiveCommit,
    ConversationProjection, ConversationStateReceiveCommit, DeliveryReceiptReceiveCommit,
    DirectEditCommit, DirectReceiveCommit, InteractionMutation, InteractionReceiveCommit,
    MemberAuthorityReceiveCommit, MlsApplicationReceiveCommit, MlsConversationProjection,
    MlsRetirementReceiveCommit, MlsSenderTransitionReceiveCommit, MlsTransitionReceiveCommit,
    PendingMlsKeyPackage, PendingMlsTransitionState, PublicEventReceiveCommit, ReceiveCommitResult,
    RejectedItemReceiveCommit, ServicePlaintextReceiveCommit, SkippedEndpointReceiveCommit,
};
use messaging_core::crypto::double_ratchet::{DrSessionState, DrSkippedMessageKey};
use messaging_core::crypto::prekeys::{PendingPreKeyBundle, PreKeyRepository};
use messaging_core::crypto::session::{DirectSession, DirectSessionKey};
use messaging_core::engine::{
    CommandReconciliation, CommandReconciliationDisposition, SubmittedCommand,
    COMMAND_RECONCILIATION_BATCH_LIMIT,
};
use messaging_core::identity::{
    DeviceEnrollmentRepository, DeviceSigningKey, FreshDeviceEnrollment, FreshDeviceIdentityState,
    MESSAGING_DEVICE_CERTIFICATE_FORMAT_VERSION,
};
use messaging_core::inbox::CommandResultRepository;
use messaging_core::outbox::{
    CommandOutboxEntry, DeliveryReceiptOutboxEntry, DeliveryReceiptRepository,
    MetadataInteractionCommit, MetadataInteractionRepository,
};
use messaging_core::proto::chat::{
    chat_command, AttachmentPlaintextMetadata, AttachmentTransferState, ChatCommand,
    ChatRetentionPreset, ChatStorageOperationState, ChatStoragePolicy, ChatStorageScope,
    ConversationCommandKind, ConversationMemberAuthorityAction, ConversationMemberAuthorityCommand,
    EncryptedObjectDescriptor, EncryptedObjectUploadSpec, VoiceNoteMetadata,
};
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
use messaging_core::store::{
    ensure_messaging_schema, DirectOutboundEditCommit, DirectOutboundRepository,
    DirectOutboundSendCommit, DirectOutboundSession, DirectSessionAdvance, MessagingRepository,
    MessagingSchemaBackend, MlsInboundRepository, MlsKeyPackageRepository, MlsOutboundEditCommit,
    MlsOutboundRepository, MlsOutboundSendCommit, MlsStartupRepository, MlsTransitionRepository,
    MlsTransitionSendCommit, PendingSenderProjection,
};
#[cfg(test)]
use messaging_native_filesystem::NativeMessagingFilesystem;
use messaging_native_filesystem::{
    cleanup_file_physical_identity, immutable_file_cleanup_item, path_ref,
};
use prost::Message;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use sha2::{Digest, Sha256};
#[cfg(any(test, feature = "acceptance-harness"))]
use ulid::Ulid;
use zeroize::Zeroizing;

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AcceptanceArchiveSelection {
    pub conversation_id: String,
    pub message_ids: Vec<String>,
}

#[cfg(feature = "acceptance-harness")]
impl AcceptanceArchiveSelection {
    pub(crate) fn validate(&self) -> Result<(), String> {
        let valid_id = |id: &str| !id.is_empty() && id.len() <= 512 && id.trim() == id;
        let mut ids = HashSet::new();
        if !valid_id(&self.conversation_id)
            || self.message_ids.is_empty()
            || self.message_ids.len() > 16
            || self.message_ids.iter().any(|id| !valid_id(id) || !ids.insert(id))
        {
            return Err("ARCHIVE_OBSERVATION_SELECTION_INVALID".into());
        }
        Ok(())
    }
}

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceArchiveHead {
    pub event_sequence: i64,
    pub event_hash: String,
}

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceArchiveMessage {
    pub event_id: String,
    pub message_id: String,
    pub event_sequence: i64,
    pub event_hash: String,
    pub committed_at_unix_ms: i64,
    pub sender_ptid: String,
    pub sender_device_id: String,
    pub original_plaintext_sha256: String,
    pub edited_text_sha256: Option<String>,
    pub edited_at_unix_ms: Option<i64>,
    pub reply_to_message_id: Option<String>,
    pub thread_root_message_id: Option<String>,
    pub retracted: bool,
    pub hidden_for_actor: bool,
}

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceArchiveRows {
    pub conversation_id: String,
    pub authority_head: AcceptanceArchiveHead,
    pub messages: Vec<AcceptanceArchiveMessage>,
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
        let mut statement = self
            .0
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|error| error.to_string())?;
        let names = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| error.to_string())?;
        for name in names {
            if name.map_err(|error| error.to_string())? == column {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn query_i64(&self, sql: &str) -> Result<i64, String> {
        self.0
            .query_row(sql, [], |row| row.get(0))
            .map_err(|error| error.to_string())
    }
}

/// ADR-3 §11.7: take a one-time pre-migration snapshot of a legacy
/// `20261029` store before `ensure_messaging_schema` drops the two content
/// tables. `VACUUM INTO` yields a consistent snapshot without stopping writes.
/// The snapshot is `<database_path>.pre-single-timeline-20261217.bak` next to
/// the database; an existing generation is preserved so a retried/failed
/// migration never overwrites its rollback point. In-memory stores have no
/// file to snapshot.
fn snapshot_legacy_before_single_timeline(
    connection: &Connection,
    database_path: Option<&Path>,
) -> Result<(), String> {
    // A fresh store has no baseline table yet; that is "not legacy". Any other
    // probe error must fail closed rather than silently skipping the snapshot.
    let baseline_exists: bool = connection
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM sqlite_master
                WHERE type = 'table' AND name = 'messaging_schema_baseline'
             )",
            [],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if !baseline_exists {
        return Ok(());
    }
    let is_legacy = connection
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM messaging_schema_baseline
                WHERE id = 1 AND identity = 20261029
             )",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|error| error.to_string())?;
    if !is_legacy {
        return Ok(());
    }
    let Some(database_path) = database_path else {
        // In-memory stores have no file to snapshot.
        return Ok(());
    };
    // Derive the snapshot from the database file name so two databases in one
    // directory never collide: `<db>.pre-single-timeline-20261217.bak`.
    let mut snapshot_path = database_path.as_os_str().to_owned();
    snapshot_path.push(".pre-single-timeline-20261217.bak");
    let snapshot_path = PathBuf::from(snapshot_path);
    if snapshot_path.exists() {
        // A prior failed attempt preserved its pre-migration rollback point.
        return Ok(());
    }
    // Escape the single-quote delimiter for the VACUUM INTO string literal.
    let snapshot_literal = snapshot_path.to_string_lossy().replace('\'', "''");
    connection
        .execute_batch(&format!("VACUUM INTO '{snapshot_literal}'"))
        .map_err(|error| format!("pre-single-timeline snapshot failed: {error}"))?;
    let snapshot_len = std::fs::metadata(&snapshot_path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if snapshot_len == 0 {
        return Err(
            "pre-single-timeline snapshot is empty; refusing to migrate without a rollback point"
                .to_string(),
        );
    }
    Ok(())
}

impl CacheCleanupJournalRepository for MobileMessagingStore {
    fn load_resumable_cache_cleanup(
        &self,
        scope_revision: &str,
    ) -> Result<Option<CacheCleanupOperation>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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

impl ConversationClearRepository for MobileMessagingStore {
    fn load_resumable_conversation_clear(
        &self,
        scope: &ChatStorageScope,
        scope_revision: &str,
        conversation_id: &str,
    ) -> Result<Option<CacheCleanupOperation>, String> {
        if scope_revision.trim().is_empty() || conversation_id.trim().is_empty() {
            return Err("mobile chat conversation clear identity is incomplete".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                            SELECT 1 WHERE message.delivery_state IN (
                                'pending', 'draft', 'submitted', 'retry_wait', 'failed'
                            )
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
                 FROM messaging_messages message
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
            return Err("mobile chat conversation clear commit binding mismatch".to_string());
        }
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
            return Err("mobile chat conversation clear authority hash changed".to_string());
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
            return Err(
                "mobile chat conversation clear boundary exceeds authority head".to_string(),
            );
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
            return Err("mobile chat conversation clear floor moved beyond the plan".to_string());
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
                            SELECT 1 WHERE message.delivery_state IN (
                                'pending', 'draft', 'submitted', 'retry_wait', 'failed'
                            )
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
                 FROM messaging_messages message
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
            return Err("mobile chat conversation clear candidate set changed".to_string());
        }
        if let Some((message_id, _, _, _, _)) = current.iter().find(|row| !row.2 || row.3 || row.4)
        {
            return Err(format!(
                "mobile chat conversation clear candidate became protected: {message_id}"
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
                        "estimated mobile conversation clear bytes"
                    )?,
                    sql_i64(
                        operation.physical_bytes_before,
                        "mobile conversation clear physical bytes before"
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
            ] {
                transaction
                    .execute(sql, parameters)
                    .map_err(|error| error.to_string())?;
            }
            let deleted = transaction
                .execute(
                    "DELETE FROM messaging_messages
                     WHERE conversation_id = ?1 AND message_id = ?2 AND event_id = ?3",
                    params![plan.conversation_id, message_id, event_id],
                )
                .map_err(|error| error.to_string())?;
            if deleted != 1 {
                return Err(format!(
                    "mobile chat conversation clear projection delete was not exact: {message_id}"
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
                            sql_i64(
                                item.expected_size_bytes,
                                "mobile conversation clear media bytes"
                            )?,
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
                        .map(|value| sql_i64(value, "mobile conversation clear bytes after"))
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

impl RetentionRepository for MobileMessagingStore {
    fn load_resumable_retention(
        &self,
        scope: &ChatStorageScope,
        scope_revision: &str,
    ) -> Result<Option<RetentionResume>, String> {
        if scope_revision.trim().is_empty() {
            return Err("mobile chat retention scope revision is empty".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                        .map_err(|_| "mobile chat retention floor hash is invalid".to_string())?,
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
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                            SELECT 1 WHERE message.delivery_state IN (
                                'pending', 'draft', 'submitted', 'retry_wait', 'failed'
                            )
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
                 FROM messaging_messages message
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
                           FROM messaging_messages expired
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
            return Err("mobile chat retention commit binding mismatch".to_string());
        }
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
            .ok_or_else(|| "mobile chat retention cutoff is missing".to_string())?;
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
        let mut possible_media_paths = std::collections::HashSet::<PathBuf>::new();
        for boundary in &plan.boundaries {
            validate_retention_boundary(&transaction, scope, boundary)?;
            for (message_id, event_id) in boundary.message_ids.iter().zip(&boundary.event_ids) {
                let eligible: i64 = transaction
                    .query_row(
                        "SELECT COUNT(*)
                         FROM messaging_messages message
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
                           AND message.delivery_state NOT IN (
                               'pending', 'draft', 'submitted', 'retry_wait', 'failed'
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
                        "mobile chat retention candidate became protected: {message_id}"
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
                let deleted = transaction
                    .execute(
                        "DELETE FROM messaging_messages
                         WHERE conversation_id = ?1 AND message_id = ?2 AND event_id = ?3",
                        params![boundary.conversation_id, message_id, event_id],
                    )
                    .map_err(|error| error.to_string())?;
                if deleted != 1 {
                    return Err(format!(
                        "mobile chat retention projection delete was not exact: {message_id}"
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
        return Err("mobile chat retention scope is incomplete".to_string());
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
        return Err("mobile chat retention scope does not match the active device".to_string());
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
        .ok_or_else(|| "mobile chat retention boundary has no authority event".to_string())?;
    if persisted_hash != boundary.authority_event_hash {
        return Err("mobile chat retention boundary authority hash changed".to_string());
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
        return Err("mobile chat retention boundary exceeds authority head".to_string());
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
        return Err("mobile chat retention floor is not monotonic".to_string());
    }
    Ok(())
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
                            "mobile messaging storage path disappeared during measurement: {}",
                            path.display()
                        )
                    })?;
                if seen.insert(identity) {
                    total = total.saturating_add(metadata.len());
                }
            }
            Ok(_) => {
                return Err(format!(
                    "mobile messaging database storage path is not a regular file: {}",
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
        return Err("mobile messaging redaction attachment references changed".to_string());
    }

    let (retracted, hidden_for_actor) = match plan.kind {
        MessageRedactionKind::Retracted => (1, 0),
        MessageRedactionKind::HiddenForActor => (0, 1),
    };
    transaction
        .execute(
            "UPDATE messaging_messages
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
                sql_i64(estimated_reclaimable_bytes, "mobile redaction bytes")?,
                sql_i64(
                    physical_bytes_before,
                    "mobile redaction physical bytes before",
                )?,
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
                    sql_i64(item.expected_size_bytes, "mobile redaction file bytes")?,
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

pub(crate) fn load_storage_retention_policy(
    store: &MobileMessagingStore,
    scope: &ChatStorageScope,
) -> Result<ChatStoragePolicy, String> {
    let connection = store
        .connection
        .lock()
        .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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

#[cfg(any(test, feature = "acceptance-harness"))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcceptanceRetentionFixture {
    pub conversation_id: String,
    pub pruned_message_id: String,
    pub protected_message_id: String,
    pub recent_message_id: String,
}

#[cfg(any(test, feature = "acceptance-harness"))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcceptanceConversationClearFixture {
    pub conversation_id: String,
    pub message_id: String,
}

pub struct MobileMessagingStore {
    connection: Mutex<Connection>,
    database_path: Option<PathBuf>,
    search_changes: Arc<AtomicU64>,
    search_authority_changes: Arc<AtomicU64>,
    search_authority_cache: Mutex<Option<(String, Vec<String>)>>,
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

pub struct ConversationSummary {
    pub last_message: Option<ConversationMessageProjection>,
    pub unread_count: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MobileConversationProjection {
    pub conversation_id: String,
    pub authority_station_id: String,
    pub federation_id: String,
    pub kind: i32,
    pub name: String,
    pub description: String,
    pub avatar_object_id: String,
    pub owner_ptid: String,
    pub members: Vec<ConversationAuthorityMemberProjection>,
    pub membership_epoch: i64,
    pub mls_epoch: i64,
    pub active: bool,
    pub updated_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MobileMemberAuthorityProjection {
    pub conversation: MobileConversationProjection,
    pub authority_sequence: i64,
    pub authority_hash: Vec<u8>,
}

pub(crate) struct ConversationCommandCommit<'a> {
    pub command: &'a ChatCommand,
    pub expected_authority_sequence: i64,
    pub expected_authority_hash: &'a [u8],
    pub created_at_unix_ms: i64,
}

pub(crate) enum ConversationMutation<'a> {
    Update {
        name: Option<&'a str>,
        description: Option<&'a str>,
        avatar_object_id: Option<&'a str>,
    },
    Dissolve,
}

pub(crate) struct ConversationMutationReceiveCommit<'a> {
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

// ADR-3: the timeline is the single `messaging_messages` table. Local
// admission rows and authority-promoted rows share one physical row. The
// canonical timeline timestamp is `COALESCE(committed_at_unix_ms,
// created_at_unix_ms)` (exposed under the mapper's `committed_at_unix_ms`
// name). Legacy empty-string identity columns read as `None` via NULLIF.
// Mobile-only composer drafts that still lack an encrypted descriptor stay
// out of the timeline until their attachments are fully staged; authority
// rows never carry that predicate (the former projection branch).
const CONVERSATION_MESSAGE_ROWS: &str = "WITH conversation_messages AS (
        SELECT NULLIF(event_id, '') AS event_id,
               event_sequence, message_id,
               sender_ptid, sender_device_id, plaintext,
               delivery_state,
               COALESCE(committed_at_unix_ms, created_at_unix_ms) AS committed_at_unix_ms,
               NULLIF(reply_to_message_id, '') AS reply_to_message_id,
               NULLIF(thread_root_message_id, '') AS thread_root_message_id,
               edited_text, edited_at_unix_ms, retracted,
               hidden_for_actor, moderated, moderation_reason_code,
               mentions_json,
               attempt_count, next_attempt_at_unix_ms, last_error_code
        FROM messaging_messages
        WHERE conversation_id = ?1 AND hidden_for_actor = 0
          AND (event_id <> '' OR NOT EXISTS (
              SELECT 1 FROM messaging_attachment_drafts attachment
              WHERE attachment.message_id = messaging_messages.message_id
                AND attachment.descriptor_bytes IS NULL
          ))
     )";

// Canonical interleaved ordering shared with Desktop. ASC is oldest-first;
// the `(event_sequence IS NULL)` tie-break keeps local rows after authority
// rows at the same timeline timestamp. Reverse every key for newest-first.
const TIMELINE_ORDER_ASC: &str = "committed_at_unix_ms ASC,
                          (event_sequence IS NULL) ASC,
                          event_sequence ASC,
                          message_id ASC";
const TIMELINE_ORDER_DESC: &str = "committed_at_unix_ms DESC,
                          (event_sequence IS NULL) DESC,
                          event_sequence DESC,
                          message_id DESC";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PendingMessageDraft {
    pub conversation_id: String,
    pub conversation_kind: i32,
    pub command_kind: i32,
    pub message_id: String,
    pub sender_ptid: String,
    pub sender_device_id: String,
    pub plaintext: String,
    pub reply_to_message_id: String,
    pub thread_root_message_id: String,
    pub attachments: Vec<messaging_core::proto::chat::AttachmentPlaintextMetadata>,
    pub attempt_count: u32,
    pub created_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PendingAttachmentUpload {
    pub(crate) transfer: AttachmentTransferRecord,
    pub(crate) filename: String,
    pub(crate) mime_type: String,
    pub(crate) plaintext_sha256: Vec<u8>,
    pub(crate) content_kind: i32,
    pub(crate) duration_ms: u32,
    pub(crate) voice_note: Option<VoiceNoteMetadata>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AttachmentDownloadProjection {
    pub(crate) conversation_id: String,
    pub(crate) message_id: String,
    pub(crate) authority_station_id: String,
    pub(crate) metadata: AttachmentPlaintextMetadata,
    pub(crate) local_cache_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CompletedSenderAttachmentSource {
    pub(crate) attachment_id: String,
    pub(crate) message_id: String,
    pub(crate) source_local_ref: String,
    pub(crate) plaintext_sha256: Vec<u8>,
    pub(crate) local_cache_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SupersededInteractionIntent {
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
pub(crate) struct SupersededConversationCommandIntent {
    pub command_id: String,
    pub conversation_id: String,
    pub command_bytes: Vec<u8>,
    pub created_at_unix_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PendingMembershipIntent {
    pub intent_id: String,
    pub conversation_id: String,
    pub action: i32,
    pub target_ptid: String,
    pub target_device_id: String,
    pub role: String,
    pub created_at_unix_ms: i64,
}

impl MobileMessagingStore {
    pub fn open(path: &Path, key: &[u8; 32]) -> Result<Self, String> {
        let connection = Connection::open(path)
            .map_err(|error| format!("open mobile messaging SQLCipher store: {error}"))?;
        connection
            .pragma_update(None, "key", format!("x'{}'", hex_bytes(key)))
            .map_err(|error| format!("unlock mobile messaging SQLCipher store: {error}"))?;
        Self::from_connection_with_path(connection, Some(path.to_path_buf()))
    }

    #[cfg(test)]
    fn in_memory() -> Result<Self, String> {
        Self::from_connection(Connection::open_in_memory().map_err(|error| error.to_string())?)
    }

    pub(crate) fn storage_database_path(&self) -> Result<PathBuf, String> {
        self.database_path
            .clone()
            .ok_or_else(|| "mobile messaging storage path is unavailable".to_string())
    }

    pub(crate) fn storage_logical_usage(
        &self,
    ) -> Result<Vec<messaging_core::storage_governance::ConversationLogicalUsage>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                        FROM messaging_messages AS message
                        WHERE message.conversation_id = conversation.conversation_id
                    ), 0),
                    COALESCE((
                        SELECT SUM(attachment.plaintext_size)
                        FROM messaging_attachment_projections AS attachment
                        JOIN messaging_messages AS message
                          ON message.message_id = attachment.message_id
                        WHERE message.conversation_id = conversation.conversation_id
                    ), 0),
                    MAX(
                        conversation.updated_at_unix_ms,
                        COALESCE((
                            SELECT MAX(message.committed_at_unix_ms)
                            FROM messaging_messages AS message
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

    pub(crate) fn storage_media_paths(&self) -> Result<Vec<PathBuf>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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

    pub(crate) fn storage_cache_protected_paths(&self) -> Result<Vec<PathBuf>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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

    pub(crate) fn pending_redaction_cleanup_operations(
        &self,
    ) -> Result<Vec<CacheCleanupOperation>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
            let connection = self
                .connection
                .lock()
                .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
            let candidate_paths = message_redaction_candidate_paths(&connection, plan)?;
            let logical_reclaimable_bytes = connection
                .query_row(
                    "SELECT length(CAST(plaintext AS BLOB))
                          + length(CAST(COALESCE(edited_text, '') AS BLOB))
                     FROM messaging_messages
                     WHERE conversation_id = ?1 AND message_id = ?2",
                    params![plan.conversation_id, plan.message_id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .unwrap_or_default();
            (
                candidate_paths,
                u64::try_from(logical_reclaimable_bytes).map_err(|_| {
                    "mobile messaging redaction logical bytes are invalid".to_string()
                })?,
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

    pub(crate) fn storage_checkpoint(&self) -> Result<(), String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|error| error.to_string())
    }

    pub(crate) fn storage_compact(&self) -> Result<(), String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")
            .map_err(|error| error.to_string())
    }

    pub(crate) fn storage_redaction_physical_bytes(&self) -> Result<u64, String> {
        let protected_paths = self.storage_cache_protected_paths()?;
        let journal_paths = {
            let connection = self
                .connection
                .lock()
                .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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

    #[cfg(any(test, feature = "acceptance-harness"))]
    pub(crate) fn seed_acceptance_retention_fixture(
        &self,
        station_peer_id: &str,
        old_plaintext_bytes: usize,
        now_unix_ms: i64,
    ) -> Result<AcceptanceRetentionFixture, String> {
        if station_peer_id.trim().is_empty()
            || !(64 * 1024..=8 * 1024 * 1024).contains(&old_plaintext_bytes)
            || now_unix_ms <= 31 * 24 * 60 * 60 * 1_000
        {
            return Err("mobile retention acceptance fixture is invalid".to_string());
        }
        let suffix = Ulid::new().to_string();
        let fixture = AcceptanceRetentionFixture {
            conversation_id: format!("acceptance-retention-{suffix}"),
            pruned_message_id: format!("acceptance-retention-pruned-{suffix}"),
            protected_message_id: format!("acceptance-retention-protected-{suffix}"),
            recent_message_id: format!("acceptance-retention-recent-{suffix}"),
        };
        let old_timestamp = now_unix_ms - 31 * 24 * 60 * 60 * 1_000;
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                    kind, name, owner_ptid, membership_epoch, mls_epoch,
                    active, updated_at_unix_ms
                 ) VALUES(?1, ?2, 'acceptance-federation', 1,
                          'Retention fixture', ?3, 1, 0, 1, ?4)",
                params![
                    fixture.conversation_id,
                    station_peer_id,
                    actor_ptid,
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        let messages = [
            (
                1_i64,
                fixture.pruned_message_id.as_str(),
                "p".repeat(old_plaintext_bytes),
                old_timestamp,
            ),
            (
                2_i64,
                fixture.protected_message_id.as_str(),
                "protected reliability state".to_string(),
                old_timestamp + 1,
            ),
            (
                3_i64,
                fixture.recent_message_id.as_str(),
                "recent message".to_string(),
                now_unix_ms,
            ),
        ];
        for (sequence, message_id, plaintext, committed_at_unix_ms) in messages {
            let event_id = format!("event-{message_id}");
            let event_hash = Sha256::digest(event_id.as_bytes()).to_vec();
            transaction
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms, created_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5, 'acceptance-peer-device',
                              ?6, 'consumed', ?7, ?7)",
                    params![
                        fixture.conversation_id,
                        event_id,
                        sequence,
                        message_id,
                        actor_ptid,
                        plaintext,
                        committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_authority_events(
                        conversation_id, event_id, event_sequence,
                        event_hash, committed_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5)",
                    params![
                        fixture.conversation_id,
                        event_id,
                        sequence,
                        event_hash,
                        committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_consumption_markers(
                        item_id, event_id, conversation_id,
                        payload_sha256, consumed_at_unix_ms
                     ) VALUES(?1, ?2, ?3, ?4, ?5)",
                    params![
                        format!("item-{message_id}"),
                        event_id,
                        fixture.conversation_id,
                        Sha256::digest(message_id.as_bytes()).to_vec(),
                        committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_message_search_fts(
                        conversation_id, message_id, plaintext, attachment_filenames
                     ) VALUES(?1, ?2, ?3, '')",
                    params![fixture.conversation_id, message_id, plaintext],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES(?1, ?2, X'01', 'pending', ?3)",
                params![
                    format!("receipt-{}", fixture.protected_message_id),
                    format!("event-{}", fixture.protected_message_id),
                    old_timestamp + 1,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES(?1, 3, ?2, ?3)",
                params![
                    fixture.conversation_id,
                    Sha256::digest(format!("event-{}", fixture.recent_message_id).as_bytes())
                        .to_vec(),
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(fixture)
    }

    #[cfg(any(test, feature = "acceptance-harness"))]
    pub(crate) fn seed_acceptance_conversation_clear_fixture(
        &self,
        station_peer_id: &str,
        plaintext_bytes: usize,
        now_unix_ms: i64,
    ) -> Result<AcceptanceConversationClearFixture, String> {
        if station_peer_id.trim().is_empty()
            || !(64 * 1024..=8 * 1024 * 1024).contains(&plaintext_bytes)
            || now_unix_ms <= 0
        {
            return Err("mobile conversation clear acceptance fixture is invalid".to_string());
        }
        let suffix = Ulid::new().to_string();
        let fixture = AcceptanceConversationClearFixture {
            conversation_id: format!("acceptance-conversation-clear-{suffix}"),
            message_id: format!("acceptance-conversation-clear-message-{suffix}"),
        };
        let event_id = format!("event-{}", fixture.message_id);
        let event_hash = Sha256::digest(event_id.as_bytes()).to_vec();
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
                params![
                    fixture.conversation_id,
                    station_peer_id,
                    actor_ptid,
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        let plaintext = "c".repeat(plaintext_bytes);
        transaction
            .execute(
                "INSERT INTO messaging_authority_events(
                    conversation_id, event_id, event_sequence, event_hash,
                    committed_at_unix_ms
                 ) VALUES(?1, ?2, 1, ?3, ?4)",
                params![fixture.conversation_id, event_id, event_hash, now_unix_ms,],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES(?1, 1, ?2, ?3)",
                params![fixture.conversation_id, event_hash, now_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_messages(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext, delivery_state,
                    committed_at_unix_ms, created_at_unix_ms
                 ) VALUES(?1, ?2, 1, ?3, ?4, 'acceptance-peer-device',
                          ?5, 'consumed', ?6, ?6)",
                params![
                    fixture.conversation_id,
                    event_id,
                    fixture.message_id,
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
                    format!("item-{}", fixture.message_id),
                    event_id,
                    fixture.conversation_id,
                    Sha256::digest(fixture.message_id.as_bytes()).to_vec(),
                    now_unix_ms,
                ],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO messaging_message_search_fts(
                    conversation_id, message_id, plaintext, attachment_filenames
                 ) VALUES(?1, ?2, ?3, '')",
                params![fixture.conversation_id, fixture.message_id, plaintext],
            )
            .map_err(|error| error.to_string())?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(fixture)
    }

    #[cfg(test)]
    pub(crate) fn execute_storage_test_sql(&self, sql: &str) -> Result<(), String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute_batch(sql)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn replace_fresh_install_identity(
        &self,
        state: &FreshDeviceIdentityState,
        archive: &messaging_core::recovery::MessagingRecoveryArchive,
        reconciliation: &messaging_core::recovery::RecoveryReconciliation,
        recovered_master: Option<(
            messaging_core::recovery::commit::RevisionScope<'_>,
            &messaging_core::recovery::commit::RestoredRecoveryMaster,
        )>,
    ) -> Result<(), String> {
        use messaging_core::recovery::{reconcile::validate_reconciliation, sqlite};

        let enrollment = &state.enrollment;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "recovered mobile messaging identity has no endpoint".to_string())?;
        let ptid = messaging_core::proto::actor_device_ptid(device)?;
        if archive.ptid != ptid {
            return Err("messaging recovery archive actor binding mismatch".into());
        }
        validate_reconciliation(archive, reconciliation)?;
        self.with_transaction(|transaction| {
            let current = transaction
                .query_row(
                    "SELECT identity.ptid, identity.device_id, recovery.status, identity.signing_key_id
                     FROM messaging_device_identity AS identity
                     JOIN messaging_recovery_state AS recovery ON recovery.id = identity.id
                     WHERE identity.id = 1",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "fresh-install messaging recovery has no pending identity".to_string()
                })?;
            if current.0 != ptid
                || current.1 != device.device_id
                || current.2 != "awaiting_device_enrollment"
                || current.3 != certificate.signing_key_id
            {
                return Err(
                    "fresh-install messaging recovery scope does not match the pending endpoint"
                        .to_string(),
                );
            }
            let durable_rows: i64 = transaction
                .query_row(
                    "SELECT
                       (SELECT COUNT(*) FROM messaging_conversations) +
                       (SELECT COUNT(*) FROM messaging_messages) +
                       (SELECT COUNT(*) FROM messaging_inbox_items) +
                       (SELECT COUNT(*) FROM messaging_command_outbox) +
                       (SELECT COUNT(*) FROM messaging_prekey_bundle) +
                       (SELECT COUNT(*) FROM messaging_mls_groups)",
                    [],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            if durable_rows != 0 {
                return Err(
                    "fresh-install messaging identity recovery refuses non-empty local data"
                        .to_string(),
                );
            }
            transaction
                .execute("DELETE FROM messaging_mls_actor_identity", [])
                .map_err(|error| error.to_string())?;
            transaction
                .execute("DELETE FROM messaging_recovery_state WHERE id = 1", [])
                .map_err(|error| error.to_string())?;
            transaction
                .execute("DELETE FROM messaging_device_identity WHERE id = 1", [])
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
                            .map_err(|_| "recovered messaging profile version is invalid")?,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_recovery_state(id, status)
                     VALUES (1, 'awaiting_device_enrollment')",
                    [],
                )
                .map_err(|error| error.to_string())?;
            sqlite::stage_history(transaction, archive)?;
            sqlite::bind_restored_retention_floors(transaction, &ptid, &device.device_id)?;
            sqlite::apply_reconciliation(transaction, reconciliation)?;
            if let Some((scope, master)) = recovered_master {
                if scope.actor_ptid != ptid || scope.device_id != device.device_id {
                    return Err("restored recovery master endpoint binding mismatch".into());
                }
                sqlite::stage_restored_master(transaction, scope, master)?;
            }
            Ok(())
        })
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn observe_selected_archive(
        &self,
        selection: &AcceptanceArchiveSelection,
    ) -> Result<AcceptanceArchiveRows, String> {
        selection.validate()?;
        self.with_transaction(|transaction| {
            let (sequence, hash): (i64, Vec<u8>) = transaction.query_row(
                "SELECT event_sequence, event_hash FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![selection.conversation_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).map_err(|_| "ARCHIVE_OBSERVATION_HEAD_MISSING".to_string())?;
            if sequence <= 0 || hash.len() != 32 || hash.iter().all(|byte| *byte == 0) {
                return Err("ARCHIVE_OBSERVATION_HEAD_INVALID".into());
            }
            let mut statement = transaction.prepare(
                "SELECT message.event_id, message.message_id, message.event_sequence,
                        authority.event_hash,
                        COALESCE(message.committed_at_unix_ms, message.created_at_unix_ms),
                        message.plaintext, message.edited_text, message.edited_at_unix_ms,
                        NULLIF(message.reply_to_message_id, ''),
                        NULLIF(message.thread_root_message_id, ''),
                        message.retracted, message.hidden_for_actor,
                        authority.committed_at_unix_ms,
                        message.sender_ptid, message.sender_device_id
                 FROM messaging_messages message
                 LEFT JOIN messaging_authority_events authority
                   ON authority.conversation_id = message.conversation_id
                  AND authority.event_id = message.event_id
                  AND authority.event_sequence = message.event_sequence
                 WHERE message.conversation_id = ?1 AND message.message_id = ?2",
            ).map_err(|_| "ARCHIVE_OBSERVATION_READ_FAILED".to_string())?;
            let mut messages = Vec::with_capacity(selection.message_ids.len());
            for id in &selection.message_ids {
                let (message, event_hash, authority_time) = statement.query_row(
                    params![selection.conversation_id, id],
                    |row| {
                        let plaintext = Zeroizing::new(row.get::<_, String>(5)?);
                        let edited = row.get::<_, Option<String>>(6)?.map(Zeroizing::new);
                        Ok((
                            AcceptanceArchiveMessage {
                                event_id: row.get(0)?,
                                message_id: row.get(1)?,
                                event_sequence: row.get(2)?,
                                event_hash: String::new(),
                                committed_at_unix_ms: row.get(4)?,
                                sender_ptid: row.get(13)?,
                                sender_device_id: row.get(14)?,
                                original_plaintext_sha256: hex::encode(Sha256::digest(plaintext.as_bytes())),
                                edited_text_sha256: edited.as_ref().map(|text| hex::encode(Sha256::digest(text.as_bytes()))),
                                edited_at_unix_ms: row.get(7)?,
                                reply_to_message_id: row.get(8)?,
                                thread_root_message_id: row.get(9)?,
                                retracted: row.get(10)?,
                                hidden_for_actor: row.get(11)?,
                            },
                            row.get::<_, Option<Vec<u8>>>(3)?,
                            row.get::<_, Option<i64>>(12)?,
                        ))
                    },
                ).map_err(|_| "ARCHIVE_OBSERVATION_MESSAGE_MISSING".to_string())?;
                let mut message = message;
                let event_hash = event_hash.ok_or("ARCHIVE_OBSERVATION_EVENT_MISSING")?;
                if event_hash.len() != 32 || event_hash.iter().all(|byte| *byte == 0)
                    || message.event_sequence <= 0 || message.event_sequence > sequence
                    || message.committed_at_unix_ms <= 0
                    // Live authority rows record local consumption time, not Station commit time.
                    || !authority_time.is_some_and(|time| time > 0)
                    || message.event_id.is_empty() || message.event_id.len() > 512
                    || message.sender_ptid.is_empty() || message.sender_ptid.len() > 512
                    || message.sender_device_id.is_empty() || message.sender_device_id.len() > 512
                    || message.reply_to_message_id.as_ref().is_some_and(|id| id.len() > 512)
                    || message.thread_root_message_id.as_ref().is_some_and(|id| id.len() > 512)
                {
                    return Err("ARCHIVE_OBSERVATION_EVENT_INVALID".into());
                }
                message.event_hash = hex::encode(event_hash);
                messages.push(message);
            }
            Ok(AcceptanceArchiveRows {
                conversation_id: selection.conversation_id.clone(),
                authority_head: AcceptanceArchiveHead {
                    event_sequence: sequence,
                    event_hash: hex::encode(hash),
                },
                messages,
            })
        })
    }

    pub fn active_device_signing_identity(
        &self,
    ) -> Result<(FreshDeviceEnrollment, DeviceSigningKey), String> {
        let enrollment = DeviceEnrollmentRepository::device_enrollment(self)?
            .ok_or_else(|| "mobile messaging device identity is unavailable".to_string())?;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "mobile messaging device identity has no endpoint".to_string())?;
        let seed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT identity.device_signing_seed
                 FROM messaging_device_identity AS identity
                 JOIN messaging_recovery_state AS recovery ON recovery.id = identity.id
                 WHERE identity.id = 1 AND recovery.status = 'active'",
                [],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| {
                "mobile messaging active device signing identity is unavailable".to_string()
            })?;
        let signing_key = DeviceSigningKey::from_parts(
            &fixed_key("device signing seed", seed)?,
            ed25519_dalek::Signature::from_bytes(&enrollment.actor_cross_signature),
            device.device_id.clone(),
        );
        if signing_key.verifying_key().as_bytes()
            != certificate.device_signing_public_key.as_slice()
        {
            return Err("mobile messaging device signing key continuity mismatch".to_string());
        }
        Ok((enrollment, signing_key))
    }

    pub(crate) fn create_membership_intent(
        &self,
        intent: &PendingMembershipIntent,
    ) -> Result<(), String> {
        if intent.intent_id.trim().is_empty()
            || intent.conversation_id.trim().is_empty()
            || intent.action <= 0
            || intent.target_ptid.trim().is_empty()
            || intent.created_at_unix_ms <= 0
        {
            return Err("mobile messaging logical membership intent is incomplete".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    pub(crate) fn pending_membership_intents(
        &self,
    ) -> Result<Vec<PendingMembershipIntent>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT intent_id, conversation_id, action, target_ptid,
                        target_device_id, role, created_at_unix_ms
                 FROM messaging_membership_intents
                 WHERE state IN ('pending_plan', 'superseded')
                 ORDER BY created_at_unix_ms, intent_id",
            )
            .map_err(|error| error.to_string())?;
        let intents = statement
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
        Ok(intents)
    }

    fn from_connection(connection: Connection) -> Result<Self, String> {
        Self::from_connection_with_path(connection, None)
    }

    fn from_connection_with_path(
        mut connection: Connection,
        database_path: Option<PathBuf>,
    ) -> Result<Self, String> {
        snapshot_legacy_before_single_timeline(&connection, database_path.as_deref())?;
        ensure_messaging_schema(&RusqliteMessagingSchema(&connection))?;
        create_mobile_messaging_adapter_schema(&connection)?;
        attachment_stages::initialize(&connection)?;
        search::initialize(&mut connection)?;
        let search_changes = Arc::new(AtomicU64::new(0));
        let changes = search_changes.clone();
        let search_authority_changes = Arc::new(AtomicU64::new(0));
        let authority_changes = search_authority_changes.clone();
        connection.update_hook(Some(move |_, _: &str, table: &str, _| {
            if search::dependency(table) {
                changes.fetch_add(1, Ordering::Relaxed);
            }
            if matches!(
                table,
                "messaging_conversations" | "messaging_conversation_members"
            ) {
                authority_changes.fetch_add(1, Ordering::Relaxed);
            }
        }));
        connection.authorizer(Some(
            |context: rusqlite::hooks::AuthContext<'_>| match context.action {
                rusqlite::hooks::AuthAction::Delete { table_name }
                    if search::dependency(table_name) =>
                {
                    rusqlite::hooks::Authorization::Ignore
                }
                _ => rusqlite::hooks::Authorization::Allow,
            },
        ));
        let store = Self {
            connection: Mutex::new(connection),
            database_path,
            search_changes,
            search_authority_changes,
            search_authority_cache: Mutex::new(None),
        };
        store.rebuild_search_index_batch()?;
        Ok(store)
    }

    pub(crate) fn mobile_conversation_projections(
        &self,
    ) -> Result<Vec<MobileConversationProjection>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, authority_station_id, federation_id,
                        kind, name, description, avatar_object_id, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                 FROM messaging_conversations ORDER BY updated_at_unix_ms DESC",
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
            .map(|row| {
                let mut members = connection
                    .prepare(
                        "SELECT ptid, role, home_station_peer_id, muted,
                                muted_until_unix_ms
                         FROM messaging_conversation_members
                         WHERE conversation_id = ?1 ORDER BY ptid",
                    )
                    .map_err(|error| error.to_string())?;
                let members = members
                    .query_map(params![row.0], |member| {
                        Ok(ConversationAuthorityMemberProjection {
                            ptid: member.get(0)?,
                            role: member.get(1)?,
                            home_station_peer_id: member.get(2)?,
                            muted: member.get(3)?,
                            muted_until_unix_ms: member.get(4)?,
                        })
                    })
                    .map_err(|error| error.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?;
                Ok(MobileConversationProjection {
                    conversation_id: row.0,
                    authority_station_id: row.1,
                    federation_id: row.2,
                    kind: row.3,
                    name: row.4,
                    description: row.5,
                    avatar_object_id: row.6,
                    owner_ptid: row.7,
                    members,
                    membership_epoch: row.8,
                    mls_epoch: row.9,
                    active: row.10,
                    updated_at_unix_ms: row.11,
                })
            })
            .collect()
    }

    pub(crate) fn mobile_member_authority_projection(
        &self,
        conversation_id: &str,
    ) -> Result<Option<MobileMemberAuthorityProjection>, String> {
        let conversation = self
            .mobile_conversation_projections()?
            .into_iter()
            .find(|conversation| conversation.conversation_id == conversation_id);
        let Some(conversation) = conversation else {
            return Ok(None);
        };
        let (authority_sequence, authority_hash) =
            MessagingRepository::authority_head(self, conversation_id)?;
        Ok(Some(MobileMemberAuthorityProjection {
            conversation,
            authority_sequence,
            authority_hash,
        }))
    }

    fn commit_conversation_state_inner(
        &self,
        commit: &ConversationStateReceiveCommit<'_>,
        member_authority: Option<&MemberAuthorityReceiveCommit<'_>>,
    ) -> Result<ReceiveCommitResult, String> {
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            let projection = commit.projection;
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
                        kind=excluded.kind, name=excluded.name,
                        owner_ptid=excluded.owner_ptid,
                        membership_epoch=excluded.membership_epoch,
                        mls_epoch=excluded.mls_epoch, active=excluded.active,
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
                        projection.active,
                        projection.updated_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "DELETE FROM messaging_conversation_members WHERE conversation_id = ?1",
                    params![projection.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            for member in &projection.members {
                transaction
                    .execute(
                        "INSERT INTO messaging_conversation_members(
                            conversation_id, ptid, role, home_station_peer_id,
                            muted, muted_until_unix_ms, active
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
                        params![
                            projection.conversation_id,
                            member.ptid,
                            member.role,
                            member.home_station_peer_id,
                            member.muted,
                            member.muted_until_unix_ms
                        ],
                    )
                    .map_err(|error| error.to_string())?;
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
                        commit.conversation_id,
                        commit.event_sequence,
                        commit.event_hash,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            if let Some(member) = member_authority {
                if validate_member_authority_projection_commit(transaction, member)? {
                    let local_changed = transaction
                        .execute(
                            "UPDATE messaging_local_commands
                             SET state = 'committed'
                             WHERE command_id = ?1
                               AND state IN ('prepared', 'submitted', 'committed')",
                            params![member.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    let outbox_changed = transaction
                        .execute(
                            "UPDATE messaging_command_outbox
                             SET state = 'committed', last_error_code = ''
                             WHERE command_id = ?1
                               AND state IN ('pending', 'retry_wait', 'submitted', 'committed')",
                            params![member.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    let intent_changed = transaction
                        .execute(
                            "UPDATE messaging_member_authority_intents
                             SET state = 'committed'
                             WHERE command_id = ?1
                               AND state IN ('prepared', 'retry_wait', 'submitted', 'committed')",
                            params![member.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if local_changed != 1 || outbox_changed != 1 || intent_changed != 1 {
                        return Err(
                            "mobile messaging member-authority projection was not fenced"
                                .to_string(),
                        );
                    }
                }
            }
            transaction
                .execute(
                    "INSERT INTO messaging_receipt_outbox(
                        receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, 'pending', ?4)",
                    params![
                        commit.receipt_id,
                        commit.event_id,
                        commit.receipt_bytes,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(result)
        })
    }

    pub(crate) fn reconcile_conversation_authority_scope(
        &self,
        conversation_id: &str,
        authority_station_id: &str,
        federation_id: &str,
    ) -> Result<bool, String> {
        // federation_id is intentionally empty for Local-scope Direct
        // conversations; only the authority station is always required.
        if conversation_id.trim().is_empty()
            || authority_station_id.trim().is_empty()
        {
            return Err("mobile messaging conversation authority scope is incomplete".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let existing = connection
            .query_row(
                "SELECT authority_station_id, federation_id
                 FROM messaging_conversations
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some((stored_authority, stored_federation)) = existing else {
            return Ok(false);
        };
        if (!stored_authority.is_empty() && stored_authority != authority_station_id)
            || (!stored_federation.is_empty() && stored_federation != federation_id)
        {
            return Err(
                "mobile messaging conversation authority scope conflicts with Station".to_string(),
            );
        }
        let changed = connection
            .execute(
                "UPDATE messaging_conversations
                 SET authority_station_id = ?2, federation_id = ?3
                 WHERE conversation_id = ?1
                   AND (authority_station_id = '' OR federation_id = '')",
                params![conversation_id, authority_station_id, federation_id],
            )
            .map_err(|error| error.to_string())?;
        Ok(changed == 1)
    }

    pub(super) fn with_transaction<T>(
        &self,
        operation: impl FnOnce(&Transaction<'_>) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        let result = operation(&transaction)?;
        transaction.commit().map_err(|error| error.to_string())?;
        Ok(result)
    }

    pub(crate) fn recovery_snapshot(
        &self,
        actor_ptid: &str,
        device_id: &str,
        actor_identity_seed: &[u8; 32],
    ) -> Result<messaging_core::recovery::MessagingRecoveryArchive, String> {
        self.with_transaction(|transaction| {
            let (version, public_key) = transaction
                .query_row(
                    "SELECT identity.profile_version, identity.actor_identity_public_key
                     FROM messaging_device_identity identity
                     JOIN messaging_recovery_state state ON state.id = identity.id
                     WHERE identity.id = 1 AND identity.ptid = ?1 AND identity.device_id = ?2
                       AND state.status = 'active'",
                    params![actor_ptid, device_id],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "messaging recovery requires an enrolled device".to_string())?;
            let expected = messaging_core::crypto::identity::IdentityKeyPair::from_seed(
                actor_identity_seed,
            );
            if public_key != expected.verifying_key().to_bytes() {
                return Err("messaging recovery actor identity does not match enrollment".into());
            }
            messaging_core::recovery::sqlite::snapshot(
                transaction,
                actor_ptid,
                actor_identity_seed,
                u64::try_from(version).map_err(|_| "invalid messaging actor profile version")?,
            )
        })
    }

    /// Observe-only receive commit: durable claimed-item marker, authority
    /// hash-chain advancement and consumption receipt, but no message
    /// projection. Used for unknown future endpoint payload kinds so the
    /// device lane keeps draining and later events stay chain-contiguous.
    fn commit_observe_only_receive(
        &self,
        commit: ObserveOnlyReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        let ObserveOnlyReceiveCommit {
            item_id,
            event_id,
            conversation_id,
            event_sequence,
            lane_sequence,
            consumer_epoch,
            payload_sha256,
            event_hash,
            previous_event_hash,
            receipt_id,
            receipt_bytes,
            consumed_at_unix_ms,
        } = commit;
        if item_id.trim().is_empty()
            || event_id.trim().is_empty()
            || conversation_id.trim().is_empty()
            || event_sequence <= 0
            || event_hash.len() != 32
            || receipt_id.trim().is_empty()
            || receipt_bytes.is_empty()
            || consumed_at_unix_ms <= 0
        {
            return Err("mobile messaging observe-only receive is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                item_id,
                event_id,
                conversation_id,
                lane_sequence,
                consumer_epoch,
                payload_sha256,
                consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                conversation_id,
                event_sequence,
                event_hash,
                previous_event_hash,
                false,
            )?;
            finish_authority_receive(
                transaction,
                conversation_id,
                event_sequence,
                event_hash,
                event_id,
                receipt_id,
                receipt_bytes,
                consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    pub(crate) fn create_message_draft_with_uploads(
        &self,
        draft: &PendingMessageDraft,
        uploads: &[PendingAttachmentUpload],
    ) -> Result<(), String> {
        let command_kind = ConversationCommandKind::try_from(draft.command_kind)
            .map_err(|_| "mobile messaging attachment draft command kind is invalid".to_string())?;
        if uploads.is_empty()
            || !draft.attachments.is_empty()
            || draft.conversation_id.trim().is_empty()
            || draft.conversation_kind <= 0
            || !matches!(
                command_kind,
                ConversationCommandKind::SendMessage | ConversationCommandKind::ForwardMessage
            )
            || draft.message_id.trim().is_empty()
            || draft.sender_ptid.trim().is_empty()
            || draft.sender_device_id.trim().is_empty()
            || draft.created_at_unix_ms <= 0
        {
            return Err("mobile messaging attachment draft intent is incomplete".to_string());
        }
        let mut previous_attachment_id: Option<&str> = None;
        for upload in uploads {
            validate_chat_attachment_transfer_record(&upload.transfer)?;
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
                return Err("mobile messaging staged attachment is invalid".to_string());
            }
            previous_attachment_id = Some(upload.transfer.attachment_id.as_str());
        }

        self.with_transaction(|transaction| {
            let changed = transaction
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, conversation_kind, command_kind, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        reply_to_message_id, thread_root_message_id, delivery_state,
                        attempt_count, next_attempt_at_unix_ms, last_error_code,
                        created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft', 0, ?10, '', ?10)
                     ON CONFLICT(conversation_id, message_id) DO NOTHING",
                    params![
                        draft.conversation_id,
                        draft.conversation_kind,
                        draft.command_kind,
                        draft.message_id,
                        draft.sender_ptid,
                        draft.sender_device_id,
                        draft.plaintext,
                        draft.reply_to_message_id,
                        draft.thread_root_message_id,
                        draft.created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("mobile messaging draft identity already exists".to_string());
            }
            for upload in uploads {
                let transfer = &upload.transfer;
                let generation = i64::try_from(transfer.generation)
                    .map_err(|_| "mobile messaging attachment generation overflow")?;
                let plaintext_size = i64::try_from(transfer.plaintext_size)
                    .map_err(|_| "mobile messaging attachment plaintext size overflow")?;
                transaction
                    .execute(
                        "INSERT INTO messaging_attachment_drafts(
                            attachment_id, conversation_id, message_id, filename,
                            mime_type, plaintext_sha256, content_kind, duration_ms,
                            descriptor_bytes, voice_note_bytes, created_at_unix_ms
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?10)",
                        params![
                            transfer.attachment_id,
                            transfer.conversation_id,
                            transfer.message_id,
                            upload.filename,
                            upload.mime_type,
                            upload.plaintext_sha256,
                            upload.content_kind,
                            upload.duration_ms,
                            encode_voice_note_column(upload.voice_note.as_ref()),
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
                // Transfer ownership and remove the composer-stage registration
                // in the same transaction: a restart cannot submit it twice.
                transaction.execute(
                    "DELETE FROM mobile_attachment_source_stages WHERE source_local_ref=?1",
                    params![transfer.source_local_ref],
                ).map_err(|error| error.to_string())?;
            }
            Ok(())
        })
    }

    pub(crate) fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        for attachment in attachments {
            messaging_core::codec::private_content::validate_attachment_plaintext_metadata(
                attachment,
            )?;
            let object = attachment
                .object
                .as_ref()
                .ok_or_else(|| "mobile messaging attachment descriptor is missing".to_string())?;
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
                    "mobile messaging attachment is not durably complete for send".to_string()
                })?;
            let descriptor_commitment = upload_commitment_fields(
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
                return Err(
                    "mobile messaging attachment is not durably complete for send".to_string(),
                );
            }
        }
        Ok(())
    }

    pub(crate) fn create_attachment_transfer(
        &self,
        transfer: &AttachmentTransferRecord,
    ) -> Result<bool, String> {
        validate_chat_attachment_transfer_record(transfer)?;
        let generation = i64::try_from(transfer.generation)
            .map_err(|_| "mobile messaging attachment generation overflow")?;
        let plaintext_size = i64::try_from(transfer.plaintext_size)
            .map_err(|_| "mobile messaging attachment plaintext size overflow")?;
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            .ok_or_else(|| {
                "mobile messaging attachment transfer conflict is unavailable".to_string()
            })?;
        if existing != *transfer {
            return Err("mobile messaging attachment transfer identity conflict".to_string());
        }
        Ok(false)
    }

    pub(crate) fn replace_completed_upload_with_download(
        &self,
        download: &AttachmentTransferRecord,
    ) -> Result<(), String> {
        validate_chat_attachment_transfer_record(download)?;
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
            return Err("mobile messaging attachment download replacement is invalid".to_string());
        }
        let plaintext_size = i64::try_from(download.plaintext_size)
            .map_err(|_| "mobile messaging attachment plaintext size overflow")?;
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err(
                "mobile messaging completed upload could not become a download".to_string(),
            );
        }
        Ok(())
    }

    pub(crate) fn attachment_transfer(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentTransferRecord>, String> {
        if attachment_id.trim().is_empty() {
            return Err("mobile messaging attachment ID is required".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    pub(crate) fn attachment_download_projection(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentDownloadProjection>, String> {
        if attachment_id.trim().is_empty() {
            return Err("mobile messaging attachment ID is required".to_string());
        }
        let projection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT message.conversation_id, attachment.message_id,
                        conversation.authority_station_id,
                        attachment.filename, attachment.mime_type,
                        attachment.content_kind, attachment.duration_ms,
                        attachment.plaintext_size, attachment.plaintext_sha256,
                        attachment.object_key, attachment.base_nonce,
                        attachment.descriptor_bytes, attachment.voice_note_bytes,
                        attachment.local_cache_path
                 FROM messaging_attachment_projections attachment
                 JOIN messaging_messages message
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
                            content_kind: row.get(5)?,
                            duration_ms: row.get::<_, i64>(6)?.try_into().map_err(|error| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    6,
                                    rusqlite::types::Type::Integer,
                                    Box::new(error),
                                )
                            })?,
                            plaintext_size: row.get::<_, i64>(7)?.try_into().map_err(|error| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    7,
                                    rusqlite::types::Type::Integer,
                                    Box::new(error),
                                )
                            })?,
                            plaintext_sha256: row.get(8)?,
                            object_key: row.get(9)?,
                            base_nonce: row.get(10)?,
                            object: Some(object),
                            voice_note: decode_voice_note_column(row.get(12)?, 12)?,
                        },
                        local_cache_path: row.get(13)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if let Some(projection) = projection.as_ref() {
            messaging_core::codec::private_content::validate_attachment_plaintext_metadata(
                &projection.metadata,
            )?;
            if projection.conversation_id.trim().is_empty()
                || projection.message_id.trim().is_empty()
                || projection.authority_station_id.trim().is_empty()
            {
                return Err(
                    "mobile messaging attachment download projection is incomplete".to_string(),
                );
            }
        }
        Ok(projection)
    }

    pub(crate) fn attachment_availability_state(
        &self,
        attachment_id: &str,
    ) -> Result<Option<String>, String> {
        if attachment_id.trim().is_empty() {
            return Err("mobile messaging attachment ID is required".to_string());
        }
        let state = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT availability_state
                 FROM messaging_attachment_projections
                 WHERE attachment_id = ?1",
                params![attachment_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if state
            .as_deref()
            .is_some_and(|value| !matches!(value, "remote" | "local"))
        {
            return Err("mobile messaging attachment availability state is invalid".to_string());
        }
        Ok(state)
    }

    pub(crate) fn completed_sender_attachment_source(
        &self,
        attachment_id: &str,
    ) -> Result<Option<CompletedSenderAttachmentSource>, String> {
        if attachment_id.trim().is_empty() {
            return Err("mobile messaging attachment ID is required".to_string());
        }
        let source = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err(
                "mobile messaging completed sender attachment source is incomplete".to_string(),
            );
        }
        Ok(source)
    }

    pub(crate) fn owns_attachment_source(&self, source_local_ref: &str) -> Result<bool, String> {
        if source_local_ref.trim().is_empty() {
            return Err("mobile messaging attachment source is required".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    pub(crate) fn attachment_upload_media_type(
        &self,
        attachment_id: &str,
    ) -> Result<String, String> {
        if attachment_id.trim().is_empty() {
            return Err("mobile messaging attachment ID is required".to_string());
        }
        let media_type = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT mime_type FROM messaging_attachment_drafts
                 WHERE attachment_id = ?1",
                params![attachment_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        Ok(media_type.unwrap_or_else(|| "application/octet-stream".to_string()))
    }

    pub(crate) fn next_due_attachment_upload(
        &self,
        now_unix_ms: i64,
    ) -> Result<Option<String>, String> {
        self.next_due_attachment(now_unix_ms, 1)
    }

    pub(crate) fn next_due_attachment_download(
        &self,
        now_unix_ms: i64,
    ) -> Result<Option<String>, String> {
        self.next_due_attachment(now_unix_ms, 2)
    }

    fn next_due_attachment(
        &self,
        now_unix_ms: i64,
        direction: i32,
    ) -> Result<Option<String>, String> {
        if now_unix_ms <= 0 {
            return Err("mobile messaging attachment retry time is invalid".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT attachment_id
                 FROM messaging_attachment_transfers
                 WHERE direction = ?1
                   AND state IN (?2, ?3, ?4, ?6)
                   AND next_attempt_at_unix_ms <= ?5
                 ORDER BY next_attempt_at_unix_ms ASC,
                          updated_at_unix_ms ASC,
                          attachment_id ASC
                 LIMIT 1",
                params![
                    direction,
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

    pub(crate) fn next_attachment_retry_at(&self) -> Result<Option<i64>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT MIN(next_attempt_at_unix_ms)
                 FROM messaging_attachment_transfers
                 WHERE state IN (?1, ?2, ?3)",
                params![
                    AttachmentTransferState::Queued as i32,
                    AttachmentTransferState::Transferring as i32,
                    AttachmentTransferState::RetryWait as i32,
                ],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    pub(crate) fn completed_attachment_sources(
        &self,
    ) -> Result<Vec<CompletedSenderAttachmentSource>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT transfer.attachment_id, transfer.message_id,
                        transfer.source_local_ref, attachment.plaintext_sha256,
                        attachment.local_cache_path
                 FROM messaging_attachment_transfers transfer
                 JOIN messaging_attachment_projections attachment
                   ON attachment.attachment_id = transfer.attachment_id
                  AND attachment.message_id = transfer.message_id
                 JOIN messaging_messages message
                   ON message.message_id = transfer.message_id
                  AND message.conversation_id = transfer.conversation_id
                 WHERE transfer.direction = 1
                   AND transfer.state = ?1
                   AND transfer.source_local_ref <> ''
                   AND message.event_id <> ''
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
            return Err(
                "mobile messaging completed sender attachment source is incomplete".to_string(),
            );
        }
        Ok(rows)
    }

    pub(crate) fn promote_completed_upload_cache(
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
            return Err("mobile messaging sender cache promotion is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err("mobile messaging sender cache promotion was not fenced".to_string());
        }
        Ok(())
    }

    pub(crate) fn clear_completed_attachment_source(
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
            return Err("mobile messaging attachment source cleanup is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_attachment_transfers
                 SET source_local_ref = ''
                 WHERE attachment_id = ?1
                   AND direction = 1
                   AND state = ?2
                   AND source_local_ref = ?3
                   AND NOT EXISTS (
                       SELECT 1 FROM messaging_messages message
                       WHERE message.conversation_id =
                             messaging_attachment_transfers.conversation_id
                         AND message.message_id =
                             messaging_attachment_transfers.message_id
                         AND message.event_id = ''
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
            return Err("mobile messaging attachment source cleanup was not fenced".to_string());
        }
        Ok(())
    }

    pub(crate) fn reconcile_completed_attachment_uploads(&self) -> Result<usize, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    pub(crate) fn complete_attachment_upload(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        validate_chat_encrypted_object_descriptor(descriptor)?;
        validate_chat_attachment_transfer_record(transfer)?;
        if updated_at_unix_ms <= 0 {
            return Err("mobile messaging attachment completion time is invalid".to_string());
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
        let expected_commitment = upload_commitment_fields(
            &transfer.conversation_id,
            &transfer.message_id,
            &transfer.attachment_id,
            &transfer.authority_station_id,
            &upload_spec,
        );
        if transfer.descriptor_sha256 != expected_commitment {
            return Err("mobile messaging attachment completion descriptor mismatch".to_string());
        }
        let generation = i64::try_from(transfer.generation)
            .map_err(|_| "mobile messaging attachment generation overflow")?;
        self.with_transaction(|transaction| {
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
                .map_err(|error| error.to_string())?
                .is_some();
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
            let draft_fenced = draft_changed == usize::from(draft_exists);
            if transfer_changed != 1 || !draft_fenced {
                return Err("mobile messaging attachment completion was not fenced".to_string());
            }
            Ok(())
        })
    }

    pub(crate) fn complete_attachment_download(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        cache_path: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        validate_chat_encrypted_object_descriptor(descriptor)?;
        validate_chat_attachment_transfer_record(transfer)?;
        if transfer.direction != 2
            || cache_path.trim().is_empty()
            || updated_at_unix_ms <= 0
            || transfer.completed_chunk_bitmap.len() != descriptor.chunk_count.div_ceil(8) as usize
            || !(0..descriptor.chunk_count).all(|chunk_index| {
                transfer.completed_chunk_bitmap[chunk_index as usize / 8] & (1 << (chunk_index % 8))
                    != 0
            })
        {
            return Err(
                "mobile messaging attachment download completion is incomplete".to_string(),
            );
        }
        let descriptor_bytes = descriptor.encode_to_vec();
        let descriptor_sha256: [u8; 32] = Sha256::digest(&descriptor_bytes).into();
        if transfer.descriptor_sha256 != descriptor_sha256 {
            return Err("mobile messaging attachment download descriptor mismatch".to_string());
        }
        let generation = i64::try_from(transfer.generation)
            .map_err(|_| "mobile messaging attachment generation overflow")?;
        self.with_transaction(|transaction| {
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
                return Err(
                    "mobile messaging attachment download completion was not fenced".to_string(),
                );
            }
            Ok(())
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn update_attachment_transfer_progress(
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
            || next_attempt_at_unix_ms < 0
            || updated_at_unix_ms <= 0
        {
            return Err("mobile messaging attachment progress is incomplete".to_string());
        }
        let generation = i64::try_from(generation)
            .map_err(|_| "mobile messaging attachment generation overflow")?;
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err("mobile messaging attachment progress target is unavailable".to_string());
        }
        Ok(())
    }

    pub(crate) fn terminalize_attachment_transfer(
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
            return Err("mobile messaging attachment terminal state is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err("mobile messaging attachment progress target is unavailable".to_string());
        }
        Ok(())
    }

    pub(crate) fn update_attachment_transfer_prepared(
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
            return Err("mobile messaging attachment preparation is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            return Err("mobile messaging attachment descriptor commitment changed".to_string());
        }
        Ok(())
    }

    pub(crate) fn load_mls_actor_identity(
        &self,
    ) -> Result<Option<(String, String, Vec<u8>)>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT ptid, device_id, identity_state
                 FROM messaging_mls_actor_identity WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub(crate) fn save_mls_actor_identity(
        &self,
        ptid: &str,
        device_id: &str,
        identity_state: &[u8],
    ) -> Result<(), String> {
        if ptid.trim().is_empty() || device_id.trim().is_empty() || identity_state.is_empty() {
            return Err("mobile messaging MLS actor-device identity is incomplete".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    pub fn command_status(
        &self,
        command_id: &str,
    ) -> Result<Option<CommandStatusProjection>, String> {
        if command_id.trim().is_empty() {
            return Err("mobile messaging command status requires command ID".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    pub fn message_sender(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Option<String>, String> {
        if conversation_id.trim().is_empty() || message_id.trim().is_empty() {
            return Err("mobile messaging projection identity is required".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT sender_ptid
                 FROM messaging_messages
                 WHERE conversation_id = ?1 AND message_id = ?2",
                params![conversation_id, message_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub fn conversation_authority_station_id(
        &self,
        conversation_id: &str,
    ) -> Result<String, String> {
        if conversation_id.trim().is_empty() {
            return Err("mobile messaging conversation ID is required".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT authority_station_id
                 FROM messaging_conversations
                 WHERE conversation_id = ?1 AND active = 1",
                params![conversation_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .filter(|authority_station_id| !authority_station_id.trim().is_empty())
            .ok_or_else(|| "mobile messaging conversation authority is unavailable".to_string())
    }

    pub fn conversation_message_projections(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty() {
            return Err("mobile messaging projection conversation ID is required".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(&format!(
                "{CONVERSATION_MESSAGE_ROWS}
                 SELECT event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        hidden_for_actor, moderated, moderation_reason_code,
                        attempt_count, next_attempt_at_unix_ms, last_error_code
                 FROM conversation_messages
                 ORDER BY {TIMELINE_ORDER_ASC}"
            ))
            .map_err(|error| error.to_string())?;
        let mut messages = statement
            .query_map(params![conversation_id], conversation_message_from_row)
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        enrich_message_projections(&connection, conversation_id, &mut messages)?;
        Ok(messages)
    }

    pub fn conversation_summary(
        &self,
        conversation_id: &str,
        actor_ptid: &str,
    ) -> Result<ConversationSummary, String> {
        if conversation_id.trim().is_empty() || actor_ptid.trim().is_empty() {
            return Err("mobile messaging summary scope is required".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut last_message = connection
            .query_row(
                &format!(
                    "{CONVERSATION_MESSAGE_ROWS}
                     SELECT event_id, event_sequence, message_id,
                            sender_ptid, sender_device_id, plaintext,
                            delivery_state, committed_at_unix_ms,
                            reply_to_message_id, thread_root_message_id,
                            edited_text, edited_at_unix_ms, retracted,
                            hidden_for_actor, moderated, moderation_reason_code,
                            attempt_count, next_attempt_at_unix_ms, last_error_code
                     FROM conversation_messages
                     ORDER BY {TIMELINE_ORDER_DESC}
                     LIMIT 1"
                ),
                params![conversation_id],
                conversation_message_from_row,
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let unread_count = connection
            .query_row(
                &format!(
                    "{CONVERSATION_MESSAGE_ROWS}
                     SELECT COUNT(*) FROM conversation_messages message
                     WHERE sender_ptid <> ?2 AND retracted = 0 AND moderated = 0
                       AND (event_sequence IS NULL OR NOT EXISTS (
                           SELECT 1 FROM read_cursors cursor
                           WHERE cursor.conversation_id = ?1
                             AND cursor.actor_ptid = ?2
                             AND cursor.last_read_sequence >= message.event_sequence
                       ))"
                ),
                params![conversation_id, actor_ptid],
                |row| row.get::<_, u64>(0),
            )
            .map_err(|error| error.to_string())?;
        if let Some(message) = last_message.as_mut() {
            enrich_message_projections(
                &connection,
                conversation_id,
                std::slice::from_mut(message),
            )?;
        }
        Ok(ConversationSummary {
            last_message,
            unread_count,
        })
    }

    pub fn thread_message_projections(
        &self,
        conversation_id: &str,
        thread_root_message_id: &str,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty() || thread_root_message_id.trim().is_empty() {
            return Err("mobile messaging thread projection identity is required".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "WITH thread_messages AS (
                    SELECT NULLIF(event_id, '') AS event_id, event_sequence, message_id,
                           sender_ptid, sender_device_id, plaintext,
                           delivery_state,
                           COALESCE(committed_at_unix_ms, created_at_unix_ms) AS committed_at_unix_ms,
                           NULLIF(reply_to_message_id, '') AS reply_to_message_id,
                           NULLIF(thread_root_message_id, '') AS thread_root_message_id,
                           edited_text, edited_at_unix_ms, retracted,
                           hidden_for_actor, moderated, moderation_reason_code,
                           attempt_count, next_attempt_at_unix_ms, last_error_code,
                           CASE WHEN message_id = ?2 THEN 0 ELSE 1 END AS root_rank
                    FROM messaging_messages
                    WHERE conversation_id = ?1
                      AND hidden_for_actor = 0
                      AND (message_id = ?2 OR thread_root_message_id = ?2)
                      AND (event_id <> '' OR NOT EXISTS (
                          SELECT 1 FROM messaging_attachment_drafts attachment
                          WHERE attachment.message_id = messaging_messages.message_id
                            AND attachment.descriptor_bytes IS NULL
                      ))
                 )
                 SELECT event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted,
                        hidden_for_actor, moderated, moderation_reason_code,
                        attempt_count, next_attempt_at_unix_ms, last_error_code
                 FROM thread_messages
                 ORDER BY root_rank ASC,
                          committed_at_unix_ms ASC,
                          (event_sequence IS NULL) ASC,
                          event_sequence ASC,
                          message_id ASC",
            )
            .map_err(|error| error.to_string())?;
        let mut messages = statement
            .query_map(
                params![conversation_id, thread_root_message_id],
                conversation_message_from_row,
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        enrich_message_projections(&connection, conversation_id, &mut messages)?;
        Ok(messages)
    }

    pub fn search_message_projections(
        &self,
        conversation_id: &str,
        query: &str,
        before: Option<(i64, &str)>,
        limit: usize,
    ) -> Result<Vec<ConversationMessageProjection>, String> {
        if conversation_id.trim().is_empty()
            || limit == 0
            || limit > 100
            || before.is_some_and(|(timestamp, message_id)| {
                timestamp <= 0 || message_id.trim().is_empty()
            })
        {
            return Err("mobile messaging search input is invalid".to_string());
        }
        let search_query = fts_phrase_query(query)?;
        let (before_timestamp, before_message_id) = before.unwrap_or((i64::MAX, "\u{10ffff}"));
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT message.event_id, message.event_sequence, message.message_id,
                        message.sender_ptid, message.sender_device_id, message.plaintext,
                        message.delivery_state,
                        COALESCE(message.committed_at_unix_ms, message.created_at_unix_ms) AS committed_at_unix_ms,
                        NULLIF(message.reply_to_message_id, '') AS reply_to_message_id,
                        NULLIF(message.thread_root_message_id, '') AS thread_root_message_id,
                        message.edited_text, message.edited_at_unix_ms, message.retracted,
                        message.hidden_for_actor, message.moderated,
                        message.moderation_reason_code,
                        message.attempt_count,
                        message.next_attempt_at_unix_ms,
                        message.last_error_code
                 FROM messaging_message_search_fts
                 JOIN messaging_messages message
                   ON message.conversation_id = messaging_message_search_fts.conversation_id
                  AND message.message_id = messaging_message_search_fts.message_id
                 WHERE messaging_message_search_fts MATCH ?1
                   AND messaging_message_search_fts.conversation_id = ?2
                   AND message.retracted = 0
                   AND message.hidden_for_actor = 0
                   AND message.moderated = 0
                   AND (
                     COALESCE(message.committed_at_unix_ms, message.created_at_unix_ms) < ?3
                     OR (
                       COALESCE(message.committed_at_unix_ms, message.created_at_unix_ms) = ?3
                       AND message.message_id < ?4
                     )
                   )
                 ORDER BY COALESCE(message.committed_at_unix_ms, message.created_at_unix_ms) DESC,
                          message.message_id DESC
                 LIMIT ?5",
            )
            .map_err(|error| error.to_string())?;
        let mut messages = statement
            .query_map(
                params![
                    search_query,
                    conversation_id,
                    before_timestamp,
                    before_message_id,
                    i64::try_from(limit)
                        .map_err(|_| "mobile messaging search limit exceeds i64")?
                ],
                conversation_message_from_row,
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        enrich_message_projections(&connection, conversation_id, &mut messages)?;
        Ok(messages)
    }

    pub(crate) fn next_due_message_draft(
        &self,
        now_unix_ms: i64,
    ) -> Result<Option<PendingMessageDraft>, String> {
        if now_unix_ms <= 0 {
            return Err("mobile messaging draft retry time is invalid".to_string());
        }
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let draft = connection
            .query_row(
                "SELECT conversation_id, conversation_kind, command_kind, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        reply_to_message_id, thread_root_message_id,
                        attempt_count, created_at_unix_ms
                 FROM messaging_messages pending
                 WHERE pending.delivery_state = 'draft'
                   AND pending.next_attempt_at_unix_ms <= ?1
                   AND NOT EXISTS (
                     SELECT 1 FROM messaging_attachment_drafts attachment
                     WHERE attachment.message_id = pending.message_id
                       AND attachment.descriptor_bytes IS NULL
                   )
                 ORDER BY pending.next_attempt_at_unix_ms, pending.created_at_unix_ms, pending.message_id
                 LIMIT 1",
                params![now_unix_ms],
                |row| {
                    Ok(PendingMessageDraft {
                        conversation_id: row.get(0)?,
                        conversation_kind: row.get(1)?,
                        command_kind: row.get(2)?,
                        message_id: row.get(3)?,
                        sender_ptid: row.get(4)?,
                        sender_device_id: row.get(5)?,
                        plaintext: row.get(6)?,
                        reply_to_message_id: row.get(7)?,
                        thread_root_message_id: row.get(8)?,
                        attachments: Vec::new(),
                        attempt_count: row.get(9)?,
                        created_at_unix_ms: row.get(10)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some(mut draft) = draft else {
            return Ok(None);
        };
        draft.attachments = load_pending_message_attachments(&connection, &draft.message_id)?;
        messaging_core::codec::private_content::encode_message_private_content(
            &draft.plaintext,
            &draft.attachments,
        )?;
        Ok(Some(draft))
    }

    pub(crate) fn schedule_message_draft_retry(
        &self,
        draft: &PendingMessageDraft,
        next_attempt_at_unix_ms: i64,
        error_code: &str,
    ) -> Result<(), String> {
        if next_attempt_at_unix_ms <= 0 || error_code.trim().is_empty() {
            return Err("mobile messaging draft retry is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_messages
                 SET attempt_count = attempt_count + 1,
                     next_attempt_at_unix_ms = ?3,
                     last_error_code = ?4
                 WHERE conversation_id = ?1
                   AND message_id = ?2
                   AND delivery_state = 'draft'
                   AND attempt_count = ?5",
                params![
                    draft.conversation_id,
                    draft.message_id,
                    next_attempt_at_unix_ms,
                    error_code,
                    i64::from(draft.attempt_count)
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging draft retry was not fenced".to_string());
        }
        Ok(())
    }

    /// Permanently fail a draft that cannot be prepared until an external
    /// condition changes (e.g. the peer's wire version is incompatible).
    /// Unlike [`Self::schedule_message_draft_retry`], this leaves `draft` so
    /// the due-draft drain stops retrying; the mobile UI already offers a
    /// resend action that creates a fresh send.
    pub(crate) fn terminalize_message_draft(
        &self,
        draft: &PendingMessageDraft,
        error_code: &str,
    ) -> Result<(), String> {
        if error_code.trim().is_empty() {
            return Err("mobile messaging draft terminal failure is incomplete".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_messages
                 SET delivery_state = 'failed',
                     next_attempt_at_unix_ms = 0,
                     last_error_code = ?3
                 WHERE conversation_id = ?1
                   AND message_id = ?2
                   AND delivery_state = 'draft'
                   AND attempt_count = ?4",
                params![
                    draft.conversation_id,
                    draft.message_id,
                    error_code,
                    i64::from(draft.attempt_count)
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging draft terminal transition was not fenced".to_string());
        }
        Ok(())
    }

    pub(crate) fn next_superseded_interaction(
        &self,
    ) -> Result<Option<SupersededInteractionIntent>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
                 ORDER BY intent.created_at_unix_ms, intent.command_id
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

    pub(crate) fn mark_interaction_reprepared(
        &self,
        superseded_command_id: &str,
        replacement_command_id: &str,
    ) -> Result<(), String> {
        if superseded_command_id.trim().is_empty() || replacement_command_id.trim().is_empty() {
            return Err(
                "mobile messaging interaction replacement identity is incomplete".to_string(),
            );
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_interaction_intents
                 SET state = 'reprepared'
                 WHERE command_id = ?1
                   AND state = 'superseded'
                   AND EXISTS (
                     SELECT 1 FROM messaging_local_commands replacement
                     WHERE replacement.command_id = ?2
                       AND replacement.conversation_id =
                           messaging_interaction_intents.conversation_id
                       AND replacement.state IN ('prepared', 'submitted', 'committed')
                   )",
                params![superseded_command_id, replacement_command_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging interaction replacement was not fenced".to_string());
        }
        Ok(())
    }

    pub(crate) fn persist_conversation_command(
        &self,
        commit: &ConversationCommandCommit<'_>,
    ) -> Result<(), String> {
        let command = commit.command;
        let intent_kind = match command.payload.as_ref() {
            Some(chat_command::Payload::UpdateConversation(update))
                if (update.name.is_some() || update.description.is_some())
                    && update.avatar_object_id.is_none()
                    && update.visibility.is_none() =>
            {
                "update"
            }
            Some(chat_command::Payload::DissolveConversation(_)) => "dissolve",
            _ => {
                return Err(
                    "mobile messaging conversation command intent is unsupported".to_string(),
                )
            }
        };
        if command.command_id.trim().is_empty()
            || command.conversation_id.trim().is_empty()
            || command.sender.as_ref().is_none_or(|sender| {
                sender.ptid.trim().is_empty() || sender.device_id.trim().is_empty()
            })
            || command.authority_station_peer_id.trim().is_empty()
            || command.delivery_plan_sha256.len() != 32
            || command.observed_membership_epoch < 0
            || command.observed_mls_epoch < 0
            || commit.created_at_unix_ms <= 0
        {
            return Err("mobile messaging conversation command is incomplete".to_string());
        }
        let command_bytes = command.encode_to_vec();
        self.with_transaction(|transaction| {
            validate_expected_authority_head(
                transaction,
                &command.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            persist_local_command(
                transaction,
                &command.command_id,
                &command.conversation_id,
                &command_bytes,
                commit.created_at_unix_ms,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_command_attempts(
                        command_id, conversation_id, message_id,
                        delivery_plan_sha256, state, created_at_unix_ms
                     ) VALUES (?1, ?2, ?2, ?3, 'prepared', ?4)",
                    params![
                        command.command_id,
                        command.conversation_id,
                        command.delivery_plan_sha256,
                        commit.created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_conversation_command_intents(
                        command_id, conversation_id, intent_kind, state, created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, 'prepared', ?4)",
                    params![
                        command.command_id,
                        command.conversation_id,
                        intent_kind,
                        commit.created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub(crate) fn persist_member_authority_command(
        &self,
        command: &ConversationMemberAuthorityCommand,
    ) -> Result<(), String> {
        let action = ConversationMemberAuthorityAction::try_from(command.action)
            .map_err(|_| "mobile messaging member-authority action is invalid".to_string())?;
        let created_at = command
            .client_timestamp
            .as_ref()
            .ok_or_else(|| "mobile messaging member-authority timestamp is invalid".to_string())?;
        if created_at.seconds < 0
            || created_at.nanos < 0
            || created_at.nanos >= 1_000_000_000
            || created_at.nanos % 1_000_000 != 0
        {
            return Err("mobile messaging member-authority timestamp is invalid".to_string());
        }
        let created_at_unix_ms = created_at
            .seconds
            .checked_mul(1_000)
            .and_then(|value| value.checked_add(i64::from(created_at.nanos) / 1_000_000))
            .filter(|value| *value > 0)
            .ok_or_else(|| "mobile messaging member-authority timestamp is invalid".to_string())?;
        if command.command_id.trim().is_empty()
            || command.conversation_id.trim().is_empty()
            || command.operator.as_ref().is_none_or(|operator| {
                operator.ptid.trim().is_empty() || operator.device_id.trim().is_empty()
            })
            || command.target_ptid.trim().is_empty()
            || action == ConversationMemberAuthorityAction::Unspecified
            || command.authority_station_peer_id.trim().is_empty()
            || command.authority_sequence <= 0
            || command.authority_hash.len() != 32
        {
            return Err("mobile messaging member-authority command is incomplete".to_string());
        }
        let command_bytes = command.encode_to_vec();
        self.with_transaction(|transaction| {
            validate_expected_authority_head(
                transaction,
                &command.conversation_id,
                command.authority_sequence,
                &command.authority_hash,
            )?;
            persist_local_command(
                transaction,
                &command.command_id,
                &command.conversation_id,
                &command_bytes,
                created_at_unix_ms,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_command_attempts(
                        command_id, conversation_id, message_id,
                        delivery_plan_sha256, state, created_at_unix_ms
                     ) VALUES (?1, ?2, ?2, ?3, 'prepared', ?4)",
                    params![
                        command.command_id,
                        command.conversation_id,
                        command.authority_hash,
                        created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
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
                        created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub(crate) fn next_superseded_conversation_command(
        &self,
    ) -> Result<Option<SupersededConversationCommandIntent>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT intent.command_id, intent.conversation_id,
                        command.command_bytes, intent.created_at_unix_ms
                 FROM messaging_conversation_command_intents intent
                 JOIN messaging_local_commands command
                   ON command.command_id = intent.command_id
                 WHERE intent.state = 'superseded'
                   AND command.state = 'superseded'
                 ORDER BY intent.created_at_unix_ms, intent.command_id
                 LIMIT 1",
                [],
                |row| {
                    Ok(SupersededConversationCommandIntent {
                        command_id: row.get(0)?,
                        conversation_id: row.get(1)?,
                        command_bytes: row.get(2)?,
                        created_at_unix_ms: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    pub(crate) fn mark_conversation_command_reprepared(
        &self,
        superseded_command_id: &str,
        replacement_command_id: &str,
    ) -> Result<(), String> {
        if superseded_command_id.trim().is_empty() || replacement_command_id.trim().is_empty() {
            return Err(
                "mobile messaging conversation command replacement identity is incomplete"
                    .to_string(),
            );
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_conversation_command_intents
                 SET state = 'reprepared'
                 WHERE command_id = ?1
                   AND state = 'superseded'
                   AND EXISTS (
                     SELECT 1 FROM messaging_local_commands replacement
                     WHERE replacement.command_id = ?2
                       AND replacement.conversation_id =
                           messaging_conversation_command_intents.conversation_id
                       AND replacement.state IN ('prepared', 'submitted', 'committed')
                   )",
                params![superseded_command_id, replacement_command_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err(
                "mobile messaging conversation command replacement was not fenced".to_string(),
            );
        }
        Ok(())
    }

    pub(crate) fn commit_conversation_mutation_event(
        &self,
        commit: &ConversationMutationReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.item_id.trim().is_empty()
            || commit.event_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.command_id.trim().is_empty()
            || commit.event_sequence <= 0
            || commit.event_hash.len() != 32
            || commit.receipt_id.trim().is_empty()
            || commit.receipt_bytes.is_empty()
            || commit.consumed_at_unix_ms <= 0
        {
            return Err("mobile messaging Conversation mutation event is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            let local_intent = transaction
                .query_row(
                    "SELECT intent.intent_kind, command.command_bytes
                     FROM messaging_conversation_command_intents intent
                     JOIN messaging_local_commands command
                       ON command.command_id = intent.command_id
                     WHERE intent.command_id = ?1",
                    params![commit.command_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if let Some((intent_kind, command_bytes)) = local_intent.as_ref() {
                validate_conversation_mutation_readback(commit, intent_kind, command_bytes)?;
            }
            let changed = match &commit.mutation {
                ConversationMutation::Update {
                    name,
                    description,
                    avatar_object_id,
                } => transaction.execute(
                    "UPDATE messaging_conversations
                     SET name = COALESCE(?2, name),
                         description = COALESCE(?3, description),
                         avatar_object_id = COALESCE(?4, avatar_object_id),
                         membership_epoch = ?5,
                         mls_epoch = ?6,
                         updated_at_unix_ms = ?7
                     WHERE conversation_id = ?1 AND active = 1",
                    params![
                        commit.conversation_id,
                        name,
                        description,
                        avatar_object_id,
                        commit.membership_epoch,
                        commit.mls_epoch,
                        commit.consumed_at_unix_ms
                    ],
                ),
                ConversationMutation::Dissolve => transaction.execute(
                    "UPDATE messaging_conversations
                     SET active = 0,
                         membership_epoch = ?2,
                         mls_epoch = ?3,
                         updated_at_unix_ms = ?4
                     WHERE conversation_id = ?1 AND active = 1",
                    params![
                        commit.conversation_id,
                        commit.membership_epoch,
                        commit.mls_epoch,
                        commit.consumed_at_unix_ms
                    ],
                ),
            }
            .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err(
                    "mobile messaging Conversation mutation projection is unavailable".to_string(),
                );
            }
            if local_intent.is_some() {
                for table in [
                    "messaging_local_commands",
                    "messaging_command_outbox",
                    "messaging_command_attempts",
                    "messaging_conversation_command_intents",
                ] {
                    let changed = transaction
                        .execute(
                            &format!(
                                "UPDATE {table} SET state = 'committed' WHERE command_id = ?1"
                            ),
                            params![commit.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err(
                            "mobile messaging Conversation command transition mismatch".to_string()
                        );
                    }
                }
            }
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    pub(crate) fn next_scheduled_work_at(&self) -> Result<Option<i64>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT MIN(next_attempt_at_unix_ms)
                 FROM (
                    SELECT next_attempt_at_unix_ms
                    FROM messaging_command_outbox
                    WHERE state IN ('pending', 'retry_wait')
                    UNION ALL
                    SELECT pending.next_attempt_at_unix_ms
                    FROM messaging_messages pending
                    WHERE pending.delivery_state = 'draft'
                      AND NOT EXISTS (
                        SELECT 1 FROM messaging_attachment_drafts attachment
                        WHERE attachment.message_id = pending.message_id
                          AND attachment.descriptor_bytes IS NULL
                      )
                    UNION ALL
                    SELECT 0
                    FROM messaging_interaction_intents
                    WHERE state = 'superseded'
                    UNION ALL
                    SELECT 0
                    FROM messaging_conversation_command_intents
                    WHERE state = 'superseded'
                 )",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    pub fn update_read_cursor(
        &self,
        conversation_id: &str,
        actor_ptid: &str,
        last_read_sequence: i64,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        if conversation_id.trim().is_empty()
            || actor_ptid.trim().is_empty()
            || last_read_sequence <= 0
            || updated_at_unix_ms <= 0
        {
            return Err("mobile messaging read cursor is incomplete".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "INSERT INTO read_cursors(
                    conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(conversation_id, actor_ptid) DO UPDATE SET
                    last_read_sequence=MAX(
                        read_cursors.last_read_sequence,
                        excluded.last_read_sequence
                    ),
                    updated_at_unix_ms=CASE
                        WHEN excluded.last_read_sequence > read_cursors.last_read_sequence
                        THEN excluded.updated_at_unix_ms
                        ELSE read_cursors.updated_at_unix_ms
                    END",
                params![
                    conversation_id,
                    actor_ptid,
                    last_read_sequence,
                    updated_at_unix_ms
                ],
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn commit_claimed_item(
        transaction: &Transaction<'_>,
        item_id: &str,
        event_id: &str,
        conversation_id: &str,
        lane_sequence: i64,
        consumer_epoch: u64,
        payload_sha256: &[u8],
        consumed_at_unix_ms: i64,
    ) -> Result<ReceiveCommitResult, String> {
        if let Some(existing) = transaction
            .query_row(
                "SELECT payload_sha256 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![item_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
        {
            return if existing == payload_sha256 {
                Ok(ReceiveCommitResult::AlreadyCommitted)
            } else {
                Err("mobile messaging replay payload hash mismatch".to_string())
            };
        }

        let claimed = transaction
            .query_row(
                "SELECT event_id, conversation_id, lane_sequence, consumer_epoch, payload_sha256
                 FROM messaging_inbox_items WHERE item_id = ?1 AND state = 'claimed'",
                params![item_id],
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
            .ok_or_else(|| "mobile messaging claimed item is unavailable".to_string())?;
        let epoch = i64::try_from(consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?;
        if claimed
            != (
                event_id.to_string(),
                conversation_id.to_string(),
                lane_sequence,
                epoch,
                payload_sha256.to_vec(),
            )
        {
            return Err("mobile messaging claimed item binding mismatch".to_string());
        }

        let cursor = transaction
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        if lane_sequence != cursor.map(|value| value.0 + 1).unwrap_or(1)
            || cursor.map(|value| epoch < value.1).unwrap_or(false)
        {
            return Err("mobile messaging lane item is not next or is stale".to_string());
        }

        transaction
            .execute(
                "INSERT INTO messaging_consumption_markers(
                    item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    item_id,
                    event_id,
                    conversation_id,
                    payload_sha256,
                    consumed_at_unix_ms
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
                params![lane_sequence, epoch, consumed_at_unix_ms],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute(
                "UPDATE messaging_inbox_items SET state = 'consumed' WHERE item_id = ?1",
                params![item_id],
            )
            .map_err(|error| error.to_string())?;
        Ok(ReceiveCommitResult::Committed)
    }

    #[cfg(test)]
    fn insert_command(&self, id: &str, bytes: &[u8], due: i64) {
        let connection = self.connection.lock().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES (?1, 'conversation-1', ?2, 'prepared', ?3)",
                params![id, bytes, due],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_messages(
                    conversation_id, conversation_kind, message_id, sender_ptid,
                    sender_device_id, plaintext, reply_to_message_id,
                    thread_root_message_id, delivery_state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES (
                    'conversation-1', 1, 'message-1', 'ptid:alice',
                    'alice-device', 'hello', '', '', 'pending', 0, ?1, '', ?1
                 )",
                params![due],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id,
                    delivery_plan_sha256, state, created_at_unix_ms
                 ) VALUES (?1, 'conversation-1', 'message-1', ?2, 'prepared', ?3)",
                params![id, vec![7u8; 32], due],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_outbox(
                    command_id, conversation_id, command_bytes, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES (?1, 'conversation-1', ?2, 'pending', 0, ?3, '', ?3)",
                params![id, bytes, due],
            )
            .unwrap();
    }
}

impl MobileMessagingStore {
    pub(crate) fn device_signing_seed(
        &self,
    ) -> Result<Option<(Zeroizing<[u8; 32]>, String)>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT device_signing_seed, signing_key_id
                 FROM messaging_device_identity WHERE id = 1",
                [],
                |row| {
                    Ok((
                        Zeroizing::new(row.get::<_, Vec<u8>>(0)?),
                        row.get::<_, String>(1)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .map(|(seed, key_id)| {
                let mut seed_bytes = Zeroizing::new([0_u8; 32]);
                if seed.len() != seed_bytes.len() {
                    return Err("mobile messaging device signing seed is invalid".to_string());
                }
                seed_bytes.copy_from_slice(&seed);
                Ok((seed_bytes, key_id))
            })
            .transpose()
    }

    pub(crate) fn refresh_device_identity_profile(
        &self,
        state: &FreshDeviceIdentityState,
    ) -> Result<(), String> {
        let enrollment = &state.enrollment;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "refreshed mobile messaging identity has no endpoint".to_string())?;
        let ptid = messaging_core::proto::actor_device_ptid(device)?;
        let next_version = i64::try_from(certificate.observed_profile_version)
            .map_err(|_| "refreshed mobile messaging profile version is invalid")?;
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        if current.0 != ptid
            || current.1 != device.device_id
            || current.2 != certificate.actor_identity_public_key
            || current.3 != certificate.actor_identity_key_fingerprint
            || next_version < current.4
        {
            return Err("refreshed mobile messaging identity continuity mismatch".to_string());
        }
        if next_version == current.4 {
            return Ok(());
        }
        let changed = transaction
            .execute(
                "UPDATE messaging_device_identity
                 SET device_signing_seed = ?1,
                     device_signing_public_key = ?2,
                     actor_cross_signature = ?3,
                     signing_key_id = ?4,
                     profile_version = ?5
                 WHERE id = 1 AND profile_version = ?6",
                params![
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
            return Err(
                "refreshed mobile messaging profile version changed concurrently".to_string(),
            );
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
}

impl DeviceEnrollmentRepository for MobileMessagingStore {
    fn device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        let row = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT ptid, device_id, actor_identity_public_key,
                        actor_identity_key_fingerprint, device_signing_public_key,
                        actor_cross_signature, signing_key_id, profile_version
                 FROM messaging_device_identity WHERE id = 1",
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
                device: Some(messaging_core::proto::actor_device_ref(row.0, row.1)),
                actor_identity_public_key: row.2,
                actor_identity_key_fingerprint: row.3,
                device_signing_public_key: row.4,
                signing_key_id: row.6,
                observed_profile_version: u64::try_from(row.7)
                    .map_err(|_| "mobile messaging profile version is invalid")?,
            },
            actor_cross_signature: row
                .5
                .try_into()
                .map_err(|_| "mobile messaging actor cross signature must be 64 bytes")?,
        }))
    }

    fn install_fresh_device_identity(
        &self,
        state: &FreshDeviceIdentityState,
    ) -> Result<(), String> {
        let enrollment = &state.enrollment;
        let certificate = &enrollment.certificate;
        let device = certificate
            .device
            .as_ref()
            .ok_or_else(|| "fresh mobile messaging device identity has no endpoint".to_string())?;
        let ptid = messaging_core::proto::actor_device_ptid(device)?;
        if device.device_id.trim().is_empty()
            || certificate.signing_key_id.trim().is_empty()
            || certificate.actor_identity_public_key.len() != 32
            || certificate.actor_identity_key_fingerprint.len() != 32
            || certificate.device_signing_public_key.len() != 32
            || certificate.observed_profile_version == 0
        {
            return Err("fresh mobile messaging device identity is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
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
                            .map_err(|_| "fresh mobile messaging profile version is invalid")?,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_recovery_state(id, status)
                     VALUES (1, 'awaiting_device_enrollment')",
                    [],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    fn pending_device_enrollment(&self) -> Result<Option<FreshDeviceEnrollment>, String> {
        let status = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    fn complete_device_enrollment(&self, device_id: &str) -> Result<(), String> {
        if device_id.trim().is_empty() {
            return Err("mobile messaging enrollment device ID is required".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_recovery_state SET status = 'active'
                 WHERE id = 1
                   AND status = 'awaiting_device_enrollment'
                   AND EXISTS (
                       SELECT 1 FROM messaging_device_identity
                       WHERE id = 1 AND device_id = ?1
                   )",
                params![device_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging enrollment state transition was not applied".to_string());
        }
        Ok(())
    }

    fn reset_device_enrollment(&self) -> Result<bool, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_recovery_state
                 SET status = 'awaiting_device_enrollment'
                 WHERE id = 1 AND status = 'active'",
                [],
            )
            .map(|changed| changed > 0)
            .map_err(|error| error.to_string())
    }
}

impl PreKeyRepository for MobileMessagingStore {
    fn has_prekey_bundle(&self) -> Result<bool, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_prekey_bundle WHERE id = 1)",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    }

    fn install_fresh_prekey_bundle(
        &self,
        signed_prekey_id: i32,
        signed_prekey_private: &[u8; 32],
        one_time_prekeys: &[(i32, [u8; 32])],
        created_at_unix_ms: i64,
    ) -> Result<(), String> {
        if signed_prekey_id <= 0 || one_time_prekeys.is_empty() || created_at_unix_ms <= 0 {
            return Err("mobile messaging fresh prekey bundle is incomplete".to_string());
        }
        let mut seen = std::collections::HashSet::with_capacity(one_time_prekeys.len());
        if one_time_prekeys
            .iter()
            .any(|(id, _)| *id <= 0 || !seen.insert(*id))
        {
            return Err("mobile messaging one-time prekey IDs are invalid".to_string());
        }
        let one_time_prekey_high_watermark = one_time_prekeys
            .iter()
            .map(|(id, _)| *id)
            .max()
            .ok_or_else(|| "mobile messaging fresh prekey bundle is incomplete".to_string())?;
        if one_time_prekeys.iter().map(|(id, _)| *id).min() != Some(1)
            || usize::try_from(one_time_prekey_high_watermark).ok() != Some(one_time_prekeys.len())
        {
            return Err("mobile messaging one-time prekey history is not contiguous".to_string());
        }
        self.with_transaction(|transaction| {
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
                return Err("mobile messaging prekeys require active device enrollment".to_string());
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
            Ok(())
        })
    }

    fn pending_prekey_bundle(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
        let Some((signed_prekey_id, signed_prekey_private)) = signed else {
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
            return Err("mobile messaging pending prekey bundle has no OPKs".to_string());
        }
        Ok(Some(PendingPreKeyBundle {
            signed_prekey_id,
            signed_prekey_private: fixed_key("signed prekey", signed_prekey_private)?,
            one_time_prekeys,
        }))
    }

    fn complete_prekey_publication(&self, signed_prekey_id: i32) -> Result<(), String> {
        self.with_transaction(|transaction| {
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
                return Err(
                    "mobile messaging prekey publication transition was not applied".to_string(),
                );
            }
            Ok(())
        })
    }
}

impl DeliveryReceiptRepository for MobileMessagingStore {
    fn next_delivery_receipt(&self) -> Result<Option<DeliveryReceiptOutboxEntry>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    fn mark_delivery_receipt_submitted(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
    ) -> Result<(), String> {
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_receipt_outbox SET state = 'submitted'
                 WHERE receipt_id = ?1
                   AND receipt_bytes = ?2
                   AND state = 'pending'",
                params![receipt_id, receipt_bytes],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err(
                "mobile messaging device consumption receipt transition mismatch".to_string(),
            );
        }
        Ok(())
    }

    fn mark_delivery_receipt_rejected(
        &self,
        receipt_id: &str,
        receipt_bytes: &[u8],
        error_code: &str,
    ) -> Result<(), String> {
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_receipt_outbox
                 SET state = 'rejected',
                     last_error_code = ?3,
                     updated_at_unix_ms = ?4
                 WHERE receipt_id = ?1
                   AND receipt_bytes = ?2
                   AND state = 'pending'",
                params![
                    receipt_id,
                    receipt_bytes,
                    error_code,
                    receipt_transition_unix_ms()
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err(
                "mobile messaging device consumption receipt transition mismatch".to_string(),
            );
        }
        Ok(())
    }
}

fn receipt_transition_unix_ms() -> i64 {
    i64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default(),
    )
    .unwrap_or_default()
}

impl MetadataInteractionRepository for MobileMessagingStore {
    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingRepository::authority_head(self, conversation_id)
    }

    fn message_sender(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Option<String>, String> {
        MobileMessagingStore::message_sender(self, conversation_id, message_id)
    }

    fn persist_metadata_interaction(
        &self,
        commit: &MetadataInteractionCommit<'_>,
    ) -> Result<(), String> {
        self.with_transaction(|transaction| {
            validate_expected_authority_head(
                transaction,
                commit.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            persist_interaction_command(
                transaction,
                commit.logical_intent_id,
                commit.replaces_command_id,
                commit.command_id,
                commit.conversation_id,
                commit.target_message_id,
                commit.interaction_kind,
                None,
                commit.command_bytes,
                commit.delivery_plan_sha256,
                commit.created_at_unix_ms,
            )
        })
    }
}

/// Borrowed fields for unknown future payload kinds.
struct ObserveOnlyReceiveCommit<'a> {
    item_id: &'a str,
    event_id: &'a str,
    conversation_id: &'a str,
    event_sequence: i64,
    lane_sequence: i64,
    consumer_epoch: u64,
    payload_sha256: &'a [u8],
    event_hash: &'a [u8],
    previous_event_hash: &'a [u8],
    receipt_id: &'a str,
    receipt_bytes: &'a [u8],
    consumed_at_unix_ms: i64,
}

impl<'a> From<&'a SkippedEndpointReceiveCommit<'a>> for ObserveOnlyReceiveCommit<'a> {
    fn from(commit: &'a SkippedEndpointReceiveCommit<'a>) -> Self {
        Self {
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
        }
    }
}

impl MessagingRepository for MobileMessagingStore {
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
        if item_id.is_empty()
            || event_id.is_empty()
            || conversation_id.is_empty()
            || lane_sequence <= 0
            || consumer_epoch == 0
            || payload_sha256.len() != 32
            || opaque_payload.is_empty()
            || now_unix_ms <= 0
        {
            return Err("mobile messaging claimed item is incomplete".to_string());
        }
        let epoch = i64::try_from(consumer_epoch).map_err(|_| "consumer epoch exceeds i64")?;
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let changed = connection
            .execute(
                "INSERT INTO messaging_inbox_items(
                    item_id, event_id, conversation_id, lane_sequence, consumer_epoch,
                    payload_sha256, payload, state, claimed_at_unix_ms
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
                   AND messaging_inbox_items.payload_sha256 = excluded.payload_sha256
                   AND messaging_inbox_items.payload = excluded.payload
                   AND excluded.consumer_epoch >= messaging_inbox_items.consumer_epoch",
                params![
                    item_id,
                    event_id,
                    conversation_id,
                    lane_sequence,
                    epoch,
                    payload_sha256,
                    opaque_payload,
                    now_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging claimed item replay conflict".to_string());
        }
        Ok(())
    }

    fn consumption_marker_matches(
        &self,
        item_id: &str,
        payload_sha256: &[u8],
    ) -> Result<bool, String> {
        Ok(self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT payload_sha256 = ?2 FROM messaging_consumption_markers WHERE item_id = ?1",
                params![item_id, payload_sha256],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or(false))
    }

    fn lane_checkpoint(&self) -> Result<(i64, u64), String> {
        let value = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT lane_sequence, consumer_epoch FROM messaging_lane_cursor WHERE id = 1",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or((0, 0));
        Ok((
            value.0,
            u64::try_from(value.1).map_err(|_| "negative consumer epoch")?,
        ))
    }

    fn commit_conversation_state(
        &self,
        commit: &ConversationStateReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_conversation_state_inner(commit, None)
    }

    fn commit_member_authority_state(
        &self,
        commit: &MemberAuthorityReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_conversation_state_inner(&commit.state, Some(commit))
    }

    fn commit_conversation_mutation_event(
        &self,
        commit: &CoreConversationMutationReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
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
        MobileMessagingStore::commit_conversation_mutation_event(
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
        )
    }

    fn conversation_projections(&self) -> Result<Vec<ConversationProjection>, String> {
        self.mobile_conversation_projections().map(|projections| {
            projections
                .into_iter()
                .map(|projection| ConversationProjection {
                    conversation_id: projection.conversation_id,
                    authority_station_id: projection.authority_station_id,
                    federation_id: projection.federation_id,
                    kind: projection.kind,
                    name: projection.name,
                    description: projection.description,
                    avatar_object_id: projection.avatar_object_id,
                    owner_ptid: projection.owner_ptid,
                    members: projection.members,
                    membership_epoch: projection.membership_epoch,
                    mls_epoch: projection.mls_epoch,
                    active: projection.active,
                    updated_at_unix_ms: projection.updated_at_unix_ms,
                })
                .collect()
        })
    }

    fn commit_public_event(
        &self,
        commit: &PublicEventReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.item_id.trim().is_empty()
            || commit.event_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.command_id.trim().is_empty()
            || commit.message_id.trim().is_empty()
            || commit.sender_ptid.trim().is_empty()
            || commit.sender_device_id.trim().is_empty()
            || commit.event_sequence <= 0
            || commit.event_hash.len() != 32
            || commit.receipt_id.trim().is_empty()
            || commit.receipt_bytes.is_empty()
            || commit.committed_at_unix_ms <= 0
            || commit.consumed_at_unix_ms <= 0
        {
            return Err("mobile messaging public event is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            let pending = transaction
                .query_row(
                    "SELECT p.conversation_id, p.message_id, p.sender_ptid,
                            p.sender_device_id, p.plaintext,
                            p.reply_to_message_id, p.thread_root_message_id
                     FROM messaging_command_attempts a
                     JOIN messaging_messages p
                       ON p.conversation_id = a.conversation_id
                      AND p.message_id = a.message_id
                     WHERE a.command_id = ?1",
                    params![commit.command_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, String>(4)?,
                            row.get::<_, String>(5)?,
                            row.get::<_, String>(6)?,
                        ))
                    },
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "mobile messaging pending sender projection is unavailable".to_string()
                })?;
            if pending.0 != commit.conversation_id
                || pending.1 != commit.message_id
                || pending.2 != commit.sender_ptid
                || pending.3 != commit.sender_device_id
                || pending.5 != commit.reply_to_message_id.unwrap_or_default()
                || pending.6 != commit.thread_root_message_id.unwrap_or_default()
            {
                return Err("mobile messaging public-event pending projection mismatch".to_string());
            }
            let attachments = load_pending_attachments(transaction, commit.message_id)?;
            let descriptors = attachments
                .iter()
                .map(|attachment| attachment.object.clone())
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| {
                    "mobile messaging pending attachment descriptor is missing".to_string()
                })?;
            if descriptors != commit.attachments {
                return Err(
                    "mobile messaging public-event attachment descriptor mismatch".to_string(),
                );
            }
            // ADR-3 promotion: the admitted local row is promoted in place to
            // the authority event. Transport columns (attempts, retry time,
            // error code, send intent) are preserved. A later verdict
            // (delivered/read) must never be downgraded back to accepted.
            let promoted_changed = transaction
                .execute(
                    "UPDATE messaging_messages
                     SET event_id = ?2,
                         event_sequence = ?3,
                         committed_at_unix_ms = ?4,
                         reply_to_message_id = ?5,
                         thread_root_message_id = ?6,
                         delivery_state = CASE
                             WHEN delivery_state IN ('delivered', 'read')
                                 THEN delivery_state
                             ELSE 'accepted'
                         END
                     WHERE conversation_id = ?1 AND message_id = ?7",
                    params![
                        commit.conversation_id,
                        commit.event_id,
                        commit.event_sequence,
                        commit.committed_at_unix_ms,
                        commit.reply_to_message_id.unwrap_or_default(),
                        commit.thread_root_message_id.unwrap_or_default(),
                        commit.message_id,
                    ],
                )
                .map_err(|error| error.to_string())?;
            persist_sender_message_attachments(transaction, commit.message_id, &attachments)?;
            index_message_search(
                transaction,
                commit.conversation_id,
                commit.message_id,
                &pending.4,
                &attachments,
            )?;
            for table in [
                "messaging_command_attempts",
                "messaging_local_commands",
                "messaging_command_outbox",
            ] {
                let changed = transaction
                    .execute(
                        &format!("UPDATE {table} SET state = 'committed' WHERE command_id = ?1"),
                        params![commit.command_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err(
                        "mobile messaging public-event command transition mismatch".to_string()
                    );
                }
            }
            if promoted_changed != 1 {
                return Err("mobile messaging public-event pending transition mismatch".to_string());
            }
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_interaction_event(
        &self,
        commit: &InteractionReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.item_id.trim().is_empty()
            || commit.event_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.message_id.trim().is_empty()
            || commit.event_sequence <= 0
            || commit.event_hash.len() != 32
            || commit.receipt_id.trim().is_empty()
            || commit.receipt_bytes.is_empty()
            || commit.consumed_at_unix_ms <= 0
        {
            return Err("mobile messaging interaction event is incomplete".to_string());
        }
        let redaction = match commit.mutation {
            InteractionMutation::Retract => Some(MessageRedactionKind::Retracted),
            InteractionMutation::HideForActor => Some(MessageRedactionKind::HiddenForActor),
            _ => None,
        }
        .map(|kind| {
            prepare_message_redaction(MessageRedactionInput {
                event_id: commit.event_id,
                conversation_id: commit.conversation_id,
                message_id: commit.message_id,
                kind,
                authority_sequence: commit.event_sequence,
                authority_event_hash: commit.event_hash,
                applied_at_unix_ms: commit.consumed_at_unix_ms,
            })
            .map_err(|error| error.to_string())
        })
        .transpose()?;
        let redaction_cleanup = redaction
            .as_ref()
            .map(|plan| self.prepare_message_redaction_cleanup(plan))
            .transpose()?;
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            if let Some(session_state) = commit.mls_session_state {
                persist_mls_session(
                    transaction,
                    commit.conversation_id,
                    session_state,
                    commit.membership_epoch,
                    commit.mls_epoch,
                    commit.consumed_at_unix_ms,
                )?;
            }
            let message_exists = transaction
                .query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM messaging_messages
                        WHERE conversation_id = ?1 AND message_id = ?2
                     )",
                    params![commit.conversation_id, commit.message_id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(|error| error.to_string())?;
            if !message_exists
                && redaction.is_none()
                && !matches!(&commit.mutation, InteractionMutation::ObserveOnly)
            {
                return Err("mobile messaging interaction target message not found".to_string());
            }
            match &commit.mutation {
                InteractionMutation::ObserveOnly => {}
                InteractionMutation::Edit {
                    edited_text,
                    edited_at_unix_ms,
                } => {
                    if *edited_at_unix_ms <= 0 {
                        return Err("mobile messaging edit timestamp is invalid".to_string());
                    }
                    let durable_text = if edited_text.is_empty() {
                        transaction
                            .query_row(
                                "SELECT edited_text FROM messaging_interaction_intents
                                 WHERE command_id = ?1 AND interaction_kind = 'edit'",
                                params![commit.command_id],
                                |row| row.get::<_, Option<String>>(0),
                            )
                            .optional()
                            .map_err(|error| error.to_string())?
                            .flatten()
                    } else {
                        Some((*edited_text).to_string())
                    }
                    .ok_or_else(|| {
                        "mobile messaging sender edit content is unavailable".to_string()
                    })?;
                    let changed = transaction
                        .execute(
                            "UPDATE messaging_messages
                             SET edited_text = ?1, edited_at_unix_ms = ?2
                             WHERE conversation_id = ?3 AND message_id = ?4",
                            params![
                                durable_text,
                                edited_at_unix_ms,
                                commit.conversation_id,
                                commit.message_id
                            ],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err(
                            "mobile messaging interaction target message not found".to_string()
                        );
                    }
                    let attachments = load_pending_attachments(transaction, commit.message_id)?;
                    index_message_search(
                        transaction,
                        commit.conversation_id,
                        commit.message_id,
                        &durable_text,
                        &attachments,
                    )?;
                }
                InteractionMutation::Retract | InteractionMutation::HideForActor => {
                    apply_message_redaction(
                        transaction,
                        redaction.as_ref().ok_or_else(|| {
                            "mobile messaging redaction plan is missing".to_string()
                        })?,
                        redaction_cleanup.as_ref().ok_or_else(|| {
                            "mobile messaging redaction cleanup plan is missing".to_string()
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
                        return Err("mobile messaging moderation event is incomplete".to_string());
                    }
                    let changed = transaction
                        .execute(
                            "UPDATE messaging_messages
                             SET moderated = 1, moderation_reason_code = ?1
                             WHERE conversation_id = ?2 AND message_id = ?3",
                            params![reason_code, commit.conversation_id, commit.message_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err(
                            "mobile messaging moderation target message not found".to_string()
                        );
                    }
                    transaction
                        .execute(
                            "DELETE FROM messaging_message_search_fts
                             WHERE conversation_id = ?1 AND message_id = ?2",
                            params![commit.conversation_id, commit.message_id],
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
                        return Err("mobile messaging reaction is incomplete".to_string());
                    }
                    if *removed {
                        transaction.execute(
                            "DELETE FROM message_reactions
                             WHERE message_id = ?1 AND actor_ptid = ?2 AND reaction = ?3",
                            params![commit.message_id, actor_ptid, reaction],
                        )
                    } else {
                        transaction.execute(
                            "INSERT OR IGNORE INTO message_reactions(
                                message_id, actor_ptid, reaction, created_at_unix_ms
                             ) VALUES (?1, ?2, ?3, ?4)",
                            params![commit.message_id, actor_ptid, reaction, created_at_unix_ms],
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
                        return Err("mobile messaging pin is incomplete".to_string());
                    }
                    if *removed {
                        transaction.execute(
                            "DELETE FROM message_pins
                             WHERE conversation_id = ?1 AND message_id = ?2",
                            params![commit.conversation_id, commit.message_id],
                        )
                    } else {
                        transaction.execute(
                            "INSERT OR REPLACE INTO message_pins(
                                conversation_id, message_id, actor_ptid, pinned_at_unix_ms
                             ) VALUES (?1, ?2, ?3, ?4)",
                            params![
                                commit.conversation_id,
                                commit.message_id,
                                actor_ptid,
                                pinned_at_unix_ms
                            ],
                        )
                    }
                    .map_err(|error| error.to_string())?;
                }
            }
            let local_intent = !commit.command_id.is_empty()
                && transaction
                    .query_row(
                        "SELECT EXISTS(
                            SELECT 1 FROM messaging_interaction_intents WHERE command_id = ?1
                         )",
                        params![commit.command_id],
                        |row| row.get::<_, bool>(0),
                    )
                    .map_err(|error| error.to_string())?;
            if local_intent {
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
                            params![commit.command_id],
                        )
                        .map_err(|error| error.to_string())?;
                    if changed != 1 {
                        return Err(
                            "mobile messaging interaction command transition mismatch".to_string()
                        );
                    }
                }
            }
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_delivery_receipt(&self, commit: &DeliveryReceiptReceiveCommit) -> Result<(), String> {
        let rank = match commit.delivery_state {
            "delivered" => 1,
            "read" => 2,
            _ => return Err("mobile messaging delivery state is invalid".to_string()),
        };
        if commit.consumer_ptid.trim().is_empty()
            || commit.consumer_device_id.trim().is_empty()
        {
            return Err("mobile messaging delivery receipt consumer identity is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.message_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(());
            }
            let changed = transaction
                .execute(
                    "UPDATE messaging_messages
                     SET delivery_state = ?1
                     WHERE conversation_id = ?2 AND message_id = ?3
                       AND CASE delivery_state
                             WHEN 'read' THEN 2
                             WHEN 'delivered' THEN 1
                             ELSE 0
                           END < ?4",
                    params![
                        commit.delivery_state,
                        commit.conversation_id,
                        commit.message_id,
                        rank
                    ],
                )
                .map_err(|error| error.to_string())?;
            if changed == 0 {
                let exists = transaction
                    .query_row(
                        "SELECT 1 FROM messaging_messages
                         WHERE conversation_id = ?1 AND message_id = ?2",
                        params![commit.conversation_id, commit.message_id],
                        |_| Ok(()),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?
                    .is_some();
                if !exists {
                    return Err("mobile messaging receipt references unknown message".to_string());
                }
            }
            // MP-D34 schema follow: persist the per-device delivered fact so
            // an originator verdict projection can reconstruct x/N; Mobile
            // itself renders no verdict UI in this scope.
            transaction
                .execute(
                    "INSERT OR IGNORE INTO messaging_message_delivery_devices(
                        conversation_id, message_id, consumer_ptid,
                        consumer_device_id, delivered_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        commit.conversation_id,
                        commit.message_id,
                        commit.consumer_ptid,
                        commit.consumer_device_id,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    fn commit_actor_read_cursor(&self, commit: &ActorReadReceiveCommit) -> Result<(), String> {
        if commit.reader_ptid.is_empty() || commit.last_read_sequence <= 0 {
            return Err("mobile messaging actor read cursor is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(());
            }
            transaction
                .execute(
                    "INSERT INTO read_cursors(
                        conversation_id, actor_ptid, last_read_sequence, updated_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(conversation_id, actor_ptid) DO UPDATE SET
                        last_read_sequence=MAX(
                            read_cursors.last_read_sequence,
                            excluded.last_read_sequence
                        ),
                        updated_at_unix_ms=CASE
                            WHEN excluded.last_read_sequence >
                                 read_cursors.last_read_sequence
                            THEN excluded.updated_at_unix_ms
                            ELSE read_cursors.updated_at_unix_ms
                        END",
                    params![
                        commit.conversation_id,
                        commit.reader_ptid,
                        commit.last_read_sequence,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "UPDATE messaging_messages
                     SET delivery_state = 'read'
                     WHERE conversation_id = ?1
                       AND event_sequence <= ?2
                       AND sender_ptid <> ?3
                       AND delivery_state <> 'failed'",
                    params![
                        commit.conversation_id,
                        commit.last_read_sequence,
                        commit.reader_ptid
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    fn next_command(&self, now_unix_ms: i64) -> Result<Option<CommandOutboxEntry>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT command_id, command_bytes, attempt_count
                 FROM messaging_command_outbox
                 WHERE state IN ('pending', 'retry_wait') AND next_attempt_at_unix_ms <= ?1
                 ORDER BY next_attempt_at_unix_ms, command_id LIMIT 1",
                params![now_unix_ms],
                |row| {
                    Ok(CommandOutboxEntry {
                        command_id: row.get(0)?,
                        command_bytes: row.get(1)?,
                        attempt_count: row.get::<_, u32>(2)?,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn mark_command_submitted(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
    ) -> Result<(), String> {
        self.with_transaction(|transaction| {
            let state = load_command_transition_state(transaction, command_id, command_bytes)?;
            if state.local_state == "committed" && state.outbox_state == "committed" {
                return Ok(());
            }
            if state.attempt_count != attempt_count
                || !matches!(state.local_state.as_str(), "prepared" | "submitted")
                || !matches!(
                    state.outbox_state.as_str(),
                    "pending" | "retry_wait" | "submitted"
                )
            {
                return Err("mobile messaging command submission transition mismatch".to_string());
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
                    params![command_id, i64::from(attempt_count)],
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
                    "UPDATE messaging_messages AS pending
                     SET delivery_state = 'submitted'
                     WHERE EXISTS (
                        SELECT 1 FROM messaging_command_attempts attempt
                        WHERE attempt.command_id = ?1
                          AND attempt.conversation_id = pending.conversation_id
                          AND attempt.message_id = pending.message_id
                     )",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let interaction_changed = transaction
                .execute(
                    "UPDATE messaging_interaction_intents SET state = 'submitted'
                     WHERE command_id = ?1
                       AND state IN ('prepared', 'retry_wait', 'submitted')",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let non_message_changed =
                transition_non_message_intents(transaction, command_id, "submitted")?;
            if local_changed != 1
                || outbox_changed != 1
                || !pending_owner_transition_is_valid(
                    transaction,
                    command_id,
                    attempt_changed,
                    pending_changed,
                    interaction_changed,
                    non_message_changed,
                )?
            {
                return Err("mobile messaging command submission was not fenced".to_string());
            }
            Ok(())
        })
    }

    fn mark_command_retry(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
        next_attempt_at_unix_ms: i64,
        error_code: &str,
    ) -> Result<(), String> {
        if next_attempt_at_unix_ms <= 0 || error_code.trim().is_empty() {
            return Err("mobile messaging command retry metadata is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let state = load_command_transition_state(transaction, command_id, command_bytes)?;
            if state.attempt_count != attempt_count
                || !matches!(state.local_state.as_str(), "prepared" | "submitted")
                || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
            {
                return Err("mobile messaging command retry transition mismatch".to_string());
            }
            let outbox_changed = transaction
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
                        i64::from(attempt_count)
                    ],
                )
                .map_err(|error| error.to_string())?;
            let attempt_changed = transaction
                .execute(
                    "UPDATE messaging_command_attempts SET state = 'retry_wait'
                     WHERE command_id = ?1 AND state IN ('prepared', 'retry_wait')",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let pending_changed = transaction
                .execute(
                    "UPDATE messaging_messages AS pending
                     SET delivery_state = 'retry_wait',
                         attempt_count = attempt_count + 1,
                         next_attempt_at_unix_ms = ?2,
                         last_error_code = ?3
                     WHERE EXISTS (
                        SELECT 1 FROM messaging_command_attempts attempt
                        WHERE attempt.command_id = ?1
                          AND attempt.conversation_id = pending.conversation_id
                          AND attempt.message_id = pending.message_id
                     )",
                    params![command_id, next_attempt_at_unix_ms, error_code],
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
                transition_non_message_intents(transaction, command_id, "retry_wait")?;
            if outbox_changed != 1
                || !pending_owner_transition_is_valid(
                    transaction,
                    command_id,
                    attempt_changed,
                    pending_changed,
                    interaction_changed,
                    non_message_changed,
                )?
            {
                return Err("mobile messaging command retry was not fenced".to_string());
            }
            Ok(())
        })
    }

    fn mark_command_failed(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
        error_code: &str,
    ) -> Result<(), String> {
        if error_code.trim().is_empty() {
            return Err("mobile messaging command failure code is required".to_string());
        }
        self.with_transaction(|transaction| {
            let state = load_command_transition_state(transaction, command_id, command_bytes)?;
            if state.attempt_count != attempt_count
                || !matches!(state.local_state.as_str(), "prepared" | "submitted")
                || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
            {
                return Err("mobile messaging command failure transition mismatch".to_string());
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
                    params![command_id, error_code, i64::from(attempt_count)],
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
                    "UPDATE messaging_messages AS pending
                     SET delivery_state = 'failed', last_error_code = ?2
                     WHERE EXISTS (
                        SELECT 1 FROM messaging_command_attempts attempt
                        WHERE attempt.command_id = ?1
                          AND attempt.conversation_id = pending.conversation_id
                          AND attempt.message_id = pending.message_id
                     )",
                    params![command_id, error_code],
                )
                .map_err(|error| error.to_string())?;
            let interaction_changed = transaction
                .execute(
                    "UPDATE messaging_interaction_intents SET state = 'failed'
                     WHERE command_id = ?1
                       AND state IN ('prepared', 'retry_wait')",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let non_message_changed =
                transition_non_message_intents(transaction, command_id, "failed")?;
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
            if local_changed != 1
                || outbox_changed != 1
                || !(pending_owner_transition_is_valid(
                    transaction,
                    command_id,
                    attempt_changed,
                    pending_changed,
                    interaction_changed,
                    non_message_changed,
                )? || (pending_transition_deleted == 1 && membership_intent_changed <= 1))
            {
                return Err("mobile messaging command failure was not fenced".to_string());
            }
            Ok(())
        })
    }

    fn mark_command_superseded(
        &self,
        command_id: &str,
        command_bytes: &[u8],
        attempt_count: u32,
    ) -> Result<(), String> {
        self.with_transaction(|transaction| {
            let state = load_command_transition_state(transaction, command_id, command_bytes)?;
            if state.attempt_count != attempt_count
                || !matches!(state.local_state.as_str(), "prepared" | "submitted")
                || !matches!(state.outbox_state.as_str(), "pending" | "retry_wait")
            {
                return Err("mobile messaging command supersede transition mismatch".to_string());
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
                    params![command_id, i64::from(attempt_count)],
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
                    "UPDATE messaging_messages AS pending
                     SET delivery_state = 'draft', last_error_code = 'stale_delivery_plan'
                     WHERE EXISTS (
                        SELECT 1 FROM messaging_command_attempts attempt
                        WHERE attempt.command_id = ?1
                          AND attempt.conversation_id = pending.conversation_id
                          AND attempt.message_id = pending.message_id
                     )",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let interaction_changed = transaction
                .execute(
                    "UPDATE messaging_interaction_intents SET state = 'superseded'
                     WHERE command_id = ?1
                       AND state IN ('prepared', 'retry_wait')",
                    params![command_id],
                )
                .map_err(|error| error.to_string())?;
            let non_message_changed =
                transition_non_message_intents(transaction, command_id, "superseded")?;
            let membership_intent_changed = transaction
                .execute(
                    "UPDATE messaging_membership_intents
                     SET state = 'superseded', command_id = ''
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
            if local_changed != 1
                || outbox_changed != 1
                || !(pending_owner_transition_is_valid(
                    transaction,
                    command_id,
                    attempt_changed,
                    pending_changed,
                    interaction_changed,
                    non_message_changed,
                )? || (pending_transition_deleted == 1 && membership_intent_changed <= 1))
            {
                return Err("mobile messaging command supersede was not fenced".to_string());
            }
            Ok(())
        })
    }

    fn submitted_commands(&self) -> Result<Vec<SubmittedCommand>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT outbox.command_id, local.conversation_id, outbox.command_bytes
                 FROM messaging_command_outbox outbox
                 JOIN messaging_local_commands local
                   ON local.command_id = outbox.command_id
                 WHERE outbox.state = 'submitted'
                   AND local.state = 'submitted'
                   AND local.command_bytes = outbox.command_bytes
                 ORDER BY outbox.created_at_unix_ms, outbox.command_id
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
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }

    fn apply_command_reconciliations(
        &self,
        reconciliations: &[CommandReconciliation],
        retry_at_unix_ms: i64,
    ) -> Result<(), String> {
        if reconciliations.len() > COMMAND_RECONCILIATION_BATCH_LIMIT
            || (!reconciliations.is_empty() && retry_at_unix_ms <= 0)
        {
            return Err("mobile messaging command reconciliation batch is invalid".to_string());
        }
        self.with_transaction(|transaction| {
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
                    return Err(
                        "mobile messaging command reconciliation binding is invalid".to_string()
                    );
                }
                let state = load_command_transition_state(
                    transaction,
                    &reconciliation.command_id,
                    &reconciliation.command_bytes,
                )?;
                if state.conversation_id != reconciliation.conversation_id
                    || state.local_state != "submitted"
                    || state.outbox_state != "submitted"
                {
                    return Err(
                        "mobile messaging command reconciliation state mismatch".to_string()
                    );
                }
            }

            for reconciliation in reconciliations {
                match &reconciliation.disposition {
                    CommandReconciliationDisposition::HomePending => {}
                    CommandReconciliationDisposition::Accepted => {
                        apply_accepted_command_result(transaction, &reconciliation.command_id)?;
                    }
                    CommandReconciliationDisposition::Failed(error_code) => {
                        apply_terminal_command_result(
                            transaction,
                            &reconciliation.command_id,
                            error_code,
                            false,
                            false,
                        )?;
                    }
                    CommandReconciliationDisposition::Superseded(error_code) => {
                        apply_terminal_command_result(
                            transaction,
                            &reconciliation.command_id,
                            error_code,
                            true,
                            false,
                        )?;
                    }
                    CommandReconciliationDisposition::NotFound => {
                        apply_not_found_command_result(
                            transaction,
                            &reconciliation.command_id,
                            retry_at_unix_ms,
                        )?;
                    }
                }
            }
            Ok(())
        })
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        Ok(self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT event_sequence, event_hash FROM messaging_authority_heads
                 WHERE conversation_id = ?1",
                params![conversation_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .unwrap_or((0, Vec::new())))
    }

    fn load_direct_session(&self, session_id: &str) -> Result<Option<DirectSession>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        load_direct_session(&connection, session_id)
    }

    fn load_direct_skipped_keys(
        &self,
        session_id: &str,
    ) -> Result<Vec<DrSkippedMessageKey>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT peer_ratchet_public_key, counter, message_key
                 FROM direct_skipped_message_keys
                 WHERE session_id = ?1 ORDER BY counter, peer_ratchet_public_key",
            )
            .map_err(|error| error.to_string())?;
        let keys = statement
            .query_map(params![session_id], |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .map(|row| {
                let (peer_pub, counter, message_key) = row.map_err(|error| error.to_string())?;
                Ok(DrSkippedMessageKey {
                    session_id: session_id.to_string(),
                    peer_pub: fixed_key("peer ratchet public key", peer_pub)?,
                    counter: u32::try_from(counter).map_err(|_| "invalid skipped-key counter")?,
                    message_key: fixed_key("skipped message key", message_key)?,
                })
            })
            .collect();
        keys
    }

    fn commit_direct_receive(
        &self,
        commit: &DirectReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.projection.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            persist_direct_crypto(
                transaction,
                commit.session,
                commit.new_skipped,
                commit.consumed_skipped,
                commit.consumed_one_time_prekey_id,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms,
                        reply_to_message_id, thread_root_message_id
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'consumed', ?8, ?8, ?9, ?10)",
                    params![
                        commit.projection.conversation_id,
                        commit.projection.event_id,
                        commit.projection.event_sequence,
                        commit.projection.message_id,
                        commit.projection.sender_ptid,
                        commit.projection.sender_device_id,
                        commit.projection.plaintext,
                        commit.projection.committed_at_unix_ms,
                        commit.projection.reply_to_message_id.clone().unwrap_or_default(),
                        commit.projection.thread_root_message_id.clone().unwrap_or_default()
                    ],
                )
                .map_err(|error| error.to_string())?;
            persist_received_message_attachments(
                transaction,
                &commit.projection.message_id,
                &commit.projection.attachments,
            )?;
            index_message_search(
                transaction,
                commit.conversation_id,
                &commit.projection.message_id,
                &commit.projection.plaintext,
                &commit.projection.attachments,
            )?;
            finish_direct_receive(
                transaction,
                commit.conversation_id,
                commit.projection.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.delivery_receipt_id,
                commit.delivery_receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_service_plaintext_receive(
        &self,
        commit: &ServicePlaintextReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'consumed', ?8, ?8)",
                    params![
                        commit.projection.conversation_id,
                        commit.projection.event_id,
                        commit.projection.event_sequence,
                        commit.projection.message_id,
                        commit.projection.sender_ptid,
                        commit.projection.sender_device_id,
                        commit.projection.fallback_text,
                        commit.projection.committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            let content_bytes = commit.projection.content.encode_to_vec();
            let source_context_bytes = commit
                .projection
                .source_context
                .as_ref()
                .map(Message::encode_to_vec)
                .unwrap_or_default();
            transaction
                .execute(
                    "INSERT INTO messaging_service_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, fallback_text,
                        source_namespace, content_bytes, source_context_bytes,
                        committed_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        commit.projection.conversation_id,
                        commit.projection.event_id,
                        commit.projection.event_sequence,
                        commit.projection.message_id,
                        commit.projection.sender_ptid,
                        commit.projection.sender_device_id,
                        commit.projection.fallback_text,
                        commit.projection.source_namespace,
                        content_bytes,
                        source_context_bytes,
                        commit.projection.committed_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            index_message_search(
                transaction,
                commit.conversation_id,
                &commit.projection.message_id,
                &commit.projection.fallback_text,
                &[],
            )?;
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_skipped_endpoint_payload(
        &self,
        commit: &SkippedEndpointReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        self.commit_observe_only_receive(commit.into())
    }

    fn commit_rejected_endpoint_payload(
        &self,
        commit: &RejectedItemReceiveCommit,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.item_id.trim().is_empty()
            || commit.event_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.lane_sequence <= 0
            || commit.consumer_epoch == 0
            || commit.payload_sha256.len() != 32
            || commit.reject_code.trim().is_empty()
            || commit.receipt_id.trim().is_empty()
            || commit.receipt_bytes.is_empty()
            || commit.rejected_at_unix_ms <= 0
        {
            return Err("mobile messaging rejected-item receive is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            // Marker + lane cursor + claimed-item state transition, with no
            // authority-chain advance and no projection.
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.rejected_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            transaction
                .execute(
                    "INSERT INTO messaging_rejected_items(
                        item_id, event_id, conversation_id, lane_sequence,
                        consumer_epoch, payload_sha256, reject_code, reject_detail,
                        receipt_id, receipt_bytes, rejected_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        commit.item_id,
                        commit.event_id,
                        commit.conversation_id,
                        commit.lane_sequence,
                        i64::try_from(commit.consumer_epoch)
                            .map_err(|_| "consumer epoch exceeds i64".to_string())?,
                        commit.payload_sha256,
                        commit.reject_code,
                        commit.reject_detail,
                        commit.receipt_id,
                        commit.receipt_bytes,
                        commit.rejected_at_unix_ms,
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "UPDATE messaging_inbox_items SET state = 'rejected' WHERE item_id = ?1",
                    params![commit.item_id],
                )
                .map_err(|error| error.to_string())?;
            Ok(ReceiveCommitResult::Committed)
        })
    }

    fn commit_direct_edit(&self, commit: &DirectEditCommit) -> Result<ReceiveCommitResult, String> {
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            persist_direct_crypto(
                transaction,
                commit.session,
                commit.new_skipped,
                commit.consumed_skipped,
                commit.consumed_one_time_prekey_id,
            )?;
            let changed = transaction
                .execute(
                    "UPDATE messaging_messages
                     SET edited_text = ?1, edited_at_unix_ms = ?2
                     WHERE conversation_id = ?3 AND message_id = ?4",
                    params![
                        commit.edited_text,
                        commit.edited_at_unix_ms,
                        commit.conversation_id,
                        commit.message_id
                    ],
                )
                .map_err(|error| error.to_string())?;
            if changed != 1 {
                return Err("mobile messaging Direct edit target is unavailable".to_string());
            }
            let attachments = load_pending_attachments(transaction, commit.message_id)?;
            index_message_search(
                transaction,
                commit.conversation_id,
                commit.message_id,
                commit.edited_text,
                &attachments,
            )?;
            finish_direct_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.delivery_receipt_id,
                commit.delivery_receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn load_signed_prekey(&self, id: i32) -> Result<[u8; 32], String> {
        let bytes = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT signed_prekey_private
                 FROM messaging_prekey_bundle
                 WHERE id = 1 AND signed_prekey_id = ?1",
                params![id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "mobile messaging signed prekey is unavailable".to_string())?;
        fixed_key("signed prekey", bytes)
    }

    fn load_one_time_prekey(&self, id: i32) -> Result<[u8; 32], String> {
        let bytes = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT private_key
                 FROM messaging_one_time_prekeys
                 WHERE prekey_id = ?1 AND state = 'available'",
                params![id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "mobile messaging one-time prekey is unavailable".to_string())?;
        fixed_key("one-time prekey", bytes)
    }

    fn validate_integrity(&self) -> Result<(), String> {
        let result: String = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        if result != "ok" {
            return Err(format!("mobile messaging integrity check failed: {result}"));
        }
        Ok(())
    }

    fn prepare_for_atomic_replace(&self) -> Result<(), String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|error| error.to_string())
    }
}

impl CommandResultRepository for MobileMessagingStore {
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
        MessagingRepository::persist_claimed_item(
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
        MessagingRepository::consumption_marker_matches(self, item_id, payload_sha256)
    }

    fn command_bytes(&self, conversation_id: &str, command_id: &str) -> Result<Vec<u8>, String> {
        if conversation_id.trim().is_empty() || command_id.trim().is_empty() {
            return Err("mobile messaging command lookup identity is incomplete".to_string());
        }
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT command_bytes
                 FROM messaging_local_commands
                 WHERE conversation_id = ?1 AND command_id = ?2",
                params![conversation_id, command_id],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "mobile messaging command result has no local command".to_string())
    }

    fn commit_command_result(
        &self,
        commit: &CommandResultReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.item_id.trim().is_empty()
            || commit.event_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.command_id.trim().is_empty()
            || commit.lane_sequence <= 0
            || commit.consumer_epoch == 0
            || commit.payload_sha256.len() != 32
            || commit.consumed_at_unix_ms <= 0
            || match &commit.disposition {
                CommandResultDisposition::Accepted => false,
                CommandResultDisposition::Failed(error_code)
                | CommandResultDisposition::Superseded(error_code) => error_code.trim().is_empty(),
            }
        {
            return Err("mobile messaging command result commit is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = Self::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            let command_state = transaction
                .query_row(
                    "SELECT command.state,
                            EXISTS(
                                SELECT 1 FROM messaging_member_authority_intents member
                                WHERE member.command_id = command.command_id
                            )
                     FROM messaging_local_commands command
                     WHERE command.command_id = ?1 AND command.conversation_id = ?2",
                    params![commit.command_id, commit.conversation_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "mobile messaging command result has no local command".to_string()
                })?;
            match &commit.disposition {
                CommandResultDisposition::Accepted => {
                    if !command_state.1 {
                        apply_accepted_command_result(transaction, commit.command_id)?;
                    }
                }
                CommandResultDisposition::Failed(error_code) => {
                    apply_terminal_command_result(
                        transaction,
                        commit.command_id,
                        error_code,
                        false,
                        command_state.0 == "failed",
                    )?;
                }
                CommandResultDisposition::Superseded(error_code) => {
                    apply_terminal_command_result(
                        transaction,
                        commit.command_id,
                        error_code,
                        true,
                        command_state.0 == "superseded",
                    )?;
                }
            }
            Ok(result)
        })
    }
}

impl AttachmentTransferRepository for MobileMessagingStore {
    fn attachment_transfer(
        &self,
        attachment_id: &str,
    ) -> Result<Option<AttachmentTransferRecord>, String> {
        MobileMessagingStore::attachment_transfer(self, attachment_id)
    }

    fn attachment_upload_media_type(&self, attachment_id: &str) -> Result<String, String> {
        MobileMessagingStore::attachment_upload_media_type(self, attachment_id)
    }

    fn update_attachment_transfer_prepared(
        &self,
        attachment_id: &str,
        descriptor_sha256: &[u8],
        partial_local_ref: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MobileMessagingStore::update_attachment_transfer_prepared(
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
        MobileMessagingStore::update_attachment_transfer_progress(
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
        MobileMessagingStore::terminalize_attachment_transfer(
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
        MobileMessagingStore::complete_attachment_upload(
            self,
            transfer,
            descriptor,
            updated_at_unix_ms,
        )
    }

    fn complete_attachment_download(
        &self,
        transfer: &AttachmentTransferRecord,
        descriptor: &EncryptedObjectDescriptor,
        cache_path: &str,
        updated_at_unix_ms: i64,
    ) -> Result<(), String> {
        MobileMessagingStore::complete_attachment_download(
            self,
            transfer,
            descriptor,
            cache_path,
            updated_at_unix_ms,
        )
    }
}

impl DirectOutboundRepository for MobileMessagingStore {
    fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[messaging_core::proto::chat::AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        MobileMessagingStore::validate_sender_attachments_ready(
            self,
            conversation_id,
            message_id,
            attachments,
        )
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingRepository::authority_head(self, conversation_id)
    }

    fn load_direct_outbound_session(
        &self,
        conversation_id: &str,
        peer: &CryptoEndpoint,
    ) -> Result<Option<DirectOutboundSession>, String> {
        peer.validate()?;
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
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
            .ok_or_else(|| "mobile messaging Direct session disappeared".to_string())?;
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
        peer: &CryptoEndpoint,
    ) -> Result<u64, String> {
        if conversation_id.trim().is_empty() {
            return Err("mobile messaging Direct conversation ID is required".to_string());
        }
        peer.validate()?;
        let generation = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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
            .map_err(|_| "mobile messaging Direct session generation is invalid".to_string())
    }

    fn persist_direct_outbound_send(
        &self,
        commit: &DirectOutboundSendCommit<'_>,
    ) -> Result<(), String> {
        self.persist_direct_send_with_admission(commit, None, &mut || Ok(()))
    }

    fn persist_direct_outbound_edit(
        &self,
        commit: &DirectOutboundEditCommit<'_>,
    ) -> Result<(), String> {
        if commit.session_advances.is_empty() {
            return Err("mobile messaging Direct edit requires sessions".to_string());
        }
        let local = &commit.session_advances[0].advanced.key.local;
        self.with_transaction(|transaction| {
            validate_expected_authority_head(
                transaction,
                commit.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            persist_interaction_command(
                transaction,
                commit.logical_intent_id,
                commit.replaces_command_id,
                commit.command_id,
                commit.conversation_id,
                commit.target_message_id,
                "edit",
                Some(commit.edited_text),
                commit.command_bytes,
                commit.delivery_plan_sha256,
                commit.created_at_unix_ms,
            )?;
            persist_direct_session_advances(
                transaction,
                commit.session_advances,
                commit.conversation_id,
                &local.ptid,
                &local.device_id,
            )
        })
    }
}

impl MobileMessagingStore {
    pub(crate) fn persist_direct_send_with_admission(
        &self,
        commit: &DirectOutboundSendCommit<'_>,
        context: Option<&[u8]>,
        admit: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<(), String> {
        validate_pending_sender(&commit.projection, commit.command_bytes)?;
        if commit.session_advances.is_empty() {
            let command = ChatCommand::decode(commit.command_bytes)
                .map_err(|_| "mobile messaging Direct send requires sessions")?;
            if !matches!(command.payload, Some(chat_command::Payload::SendMessage(ref send))
                if send.direct_payloads.is_empty() && send.mls_application_payload.is_empty())
            {
                return Err("mobile messaging Direct send requires sessions".into());
            }
        }
        self.with_transaction(|transaction| {
            if commit.session_advances.is_empty() {
                let self_direct: bool = transaction.query_row(
                    "SELECT EXISTS(SELECT 1 FROM messaging_conversations c
                     WHERE c.conversation_id = ?1 AND c.kind = 1 AND c.active = 1
                       AND c.owner_ptid = ?2 AND (SELECT COUNT(*) FROM messaging_conversation_members m
                         WHERE m.conversation_id = c.conversation_id AND m.active = 1) = 1
                       AND EXISTS(SELECT 1 FROM messaging_conversation_members m
                         WHERE m.conversation_id = c.conversation_id AND m.ptid = ?2 AND m.active = 1))",
                    params![commit.projection.conversation_id, commit.projection.sender_ptid], |row| row.get(0),
                ).map_err(|error| error.to_string())?;
                if !self_direct { return Err("mobile messaging Direct send requires sessions".into()); }
            }
            if context.is_some() {
                agent_action::require_conversation(transaction, commit.projection.conversation_id,
                    commit.projection.sender_ptid)?;
            }
            validate_expected_authority_head(
                transaction,
                commit.projection.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            admit()?;
            persist_pending_sender(transaction, commit.command_bytes, &commit.projection)?;
            agent_action::bind_send_context(transaction, commit.projection.command_id, context)?;
            persist_direct_session_advances(
                transaction,
                commit.session_advances,
                commit.projection.conversation_id,
                commit.projection.sender_ptid,
                commit.projection.sender_device_id,
            )
        })
    }

    pub(crate) fn persist_mls_send_with_admission(
        &self,
        commit: &MlsOutboundSendCommit<'_>,
        context: Option<&[u8]>,
        admit: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<(), String> {
        validate_pending_sender(&commit.projection, commit.command_bytes)?;
        MlsOutboundRepository::validate_sender_attachments_ready(
            self,
            commit.projection.conversation_id,
            commit.projection.message_id,
            commit.projection.attachments,
        )?;
        if commit.session_state.is_empty() || commit.membership_epoch < 0 || commit.mls_epoch < 0 {
            return Err("mobile messaging MLS send state is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            if context.is_some() {
                agent_action::require_conversation(transaction, commit.projection.conversation_id,
                    commit.projection.sender_ptid)?;
            }
            validate_expected_authority_head(
                transaction,
                commit.projection.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            admit()?;
            persist_pending_sender(transaction, commit.command_bytes, &commit.projection)?;
            agent_action::bind_send_context(transaction, commit.projection.command_id, context)?;
            persist_mls_session(
                transaction,
                commit.projection.conversation_id,
                commit.session_state,
                commit.membership_epoch,
                commit.mls_epoch,
                commit.projection.created_at_unix_ms,
            )
        })
    }
}

impl MlsOutboundRepository for MobileMessagingStore {
    fn validate_sender_attachments_ready(
        &self,
        conversation_id: &str,
        message_id: &str,
        attachments: &[messaging_core::proto::chat::AttachmentPlaintextMetadata],
    ) -> Result<(), String> {
        MobileMessagingStore::validate_sender_attachments_ready(
            self, conversation_id, message_id, attachments,
        )
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingRepository::authority_head(self, conversation_id)
    }

    fn persist_mls_outbound_send(&self, commit: &MlsOutboundSendCommit<'_>) -> Result<(), String> {
        self.persist_mls_send_with_admission(commit, None, &mut || Ok(()))
    }

    fn persist_mls_outbound_edit(&self, commit: &MlsOutboundEditCommit<'_>) -> Result<(), String> {
        if commit.command_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.target_message_id.trim().is_empty()
            || commit.edited_text.trim().is_empty()
            || commit.command_bytes.is_empty()
            || commit.delivery_plan_sha256.len() != 32
            || commit.session_state.is_empty()
            || commit.membership_epoch < 0
            || commit.mls_epoch < 0
            || commit.created_at_unix_ms <= 0
        {
            return Err("mobile messaging MLS edit state is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            validate_expected_authority_head(
                transaction,
                commit.conversation_id,
                commit.expected_authority_sequence,
                commit.expected_authority_hash,
            )?;
            persist_interaction_command(
                transaction,
                commit.logical_intent_id,
                commit.replaces_command_id,
                commit.command_id,
                commit.conversation_id,
                commit.target_message_id,
                "edit",
                Some(commit.edited_text),
                commit.command_bytes,
                commit.delivery_plan_sha256,
                commit.created_at_unix_ms,
            )?;
            persist_mls_session(
                transaction,
                commit.conversation_id,
                commit.session_state,
                commit.membership_epoch,
                commit.mls_epoch,
                commit.created_at_unix_ms,
            )
        })
    }
}

impl MlsTransitionRepository for MobileMessagingStore {
    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingRepository::authority_head(self, conversation_id)
    }

    fn persist_mls_transition(&self, commit: &MlsTransitionSendCommit<'_>) -> Result<(), String> {
        if commit.command_id.trim().is_empty()
            || commit.conversation_id.trim().is_empty()
            || commit.transition_id.trim().is_empty()
            || commit.delivery_plan_sha256.len() != 32
            || commit.command_bytes.is_empty()
            || commit.pending_transition_state.is_empty()
            || commit.created_at_unix_ms <= 0
        {
            return Err("mobile messaging MLS transition state is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            if let Some(intent_id) = commit.logical_intent_id {
                let changed = transaction
                    .execute(
                        "UPDATE messaging_membership_intents
                         SET state = 'prepared', command_id = ?2
                         WHERE intent_id = ?1 AND conversation_id = ?3
                           AND state IN ('pending_plan', 'superseded')",
                        params![intent_id, commit.command_id, commit.conversation_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err(
                        "mobile messaging logical membership intent is not pending".to_string()
                    );
                }
            }
            persist_local_command(
                transaction,
                commit.command_id,
                commit.conversation_id,
                commit.command_bytes,
                commit.created_at_unix_ms,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_command_attempts(
                        command_id, conversation_id, message_id,
                        delivery_plan_sha256, state, created_at_unix_ms
                     ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
                    params![
                        commit.command_id,
                        commit.conversation_id,
                        commit.transition_id,
                        commit.delivery_plan_sha256,
                        commit.created_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "INSERT INTO messaging_mls_pending_transitions(
                        conversation_id, transition_id, command_id, transition_state
                     ) VALUES (?1, ?2, ?3, ?4)",
                    params![
                        commit.conversation_id,
                        commit.transition_id,
                        commit.command_id,
                        commit.pending_transition_state
                    ],
                )
                .map_err(|error| error.to_string())?;
            Ok(())
        })
    }
}

impl MlsKeyPackageRepository for MobileMessagingStore {
    fn has_mls_key_packages(&self) -> Result<bool, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_mls_key_packages)",
                [],
                |row| row.get(0),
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
            return Err("mobile messaging MLS KeyPackage batch is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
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
                return Err(
                    "mobile messaging MLS KeyPackages require active device enrollment".to_string(),
                );
            }
            persist_mls_provider_pool(transaction, provider_pool_state, created_at_unix_ms)?;
            let mut package_ids = std::collections::HashSet::with_capacity(packages.len());
            for package in packages {
                let package_id = hex_bytes(Sha256::digest(package).as_slice());
                if !package_ids.insert(package_id.clone()) {
                    return Err(
                        "mobile messaging MLS KeyPackage batch contains duplicates".to_string()
                    );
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
            Ok(())
        })
    }

    fn pending_mls_key_packages(&self) -> Result<Vec<PendingMlsKeyPackage>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT package_id, data FROM messaging_mls_key_packages
                 WHERE state = 'awaiting_publication' ORDER BY package_id",
            )
            .map_err(|error| error.to_string())?;
        let packages = statement
            .query_map([], |row| {
                Ok(PendingMlsKeyPackage {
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
            return Err("mobile messaging MLS KeyPackage ID is required".to_string());
        }
        let changed = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .execute(
                "UPDATE messaging_mls_key_packages SET state = 'published'
                 WHERE package_id = ?1 AND state = 'awaiting_publication'",
                params![package_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging MLS KeyPackage publication was not applied".to_string());
        }
        Ok(())
    }
}

impl MlsStartupRepository for MobileMessagingStore {
    fn list_mls_session_states(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, session_state
                 FROM messaging_mls_groups ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let states = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(states)
    }

    fn load_mls_join_provider_pool(&self) -> Result<Option<Vec<u8>>, String> {
        load_mls_provider_pool(&self.connection)
    }

    fn list_pending_mls_transitions(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT conversation_id, transition_state
                 FROM messaging_mls_pending_transitions ORDER BY conversation_id",
            )
            .map_err(|error| error.to_string())?;
        let transitions = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(transitions)
    }
}

impl MlsInboundRepository for MobileMessagingStore {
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
        MessagingRepository::persist_claimed_item(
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
        MessagingRepository::consumption_marker_matches(self, item_id, payload_sha256)
    }

    fn authority_head(&self, conversation_id: &str) -> Result<(i64, Vec<u8>), String> {
        MessagingRepository::authority_head(self, conversation_id)
    }

    fn load_mls_session_state(&self, conversation_id: &str) -> Result<Option<Vec<u8>>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT session_state FROM messaging_mls_groups WHERE conversation_id = ?1",
                params![conversation_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn load_mls_join_provider_pool(&self) -> Result<Option<Vec<u8>>, String> {
        load_mls_provider_pool(&self.connection)
    }

    fn has_mls_retired_checkpoint(&self, conversation_id: &str) -> Result<bool, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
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

    fn pending_mls_transition(
        &self,
        conversation_id: &str,
    ) -> Result<Option<PendingMlsTransitionState>, String> {
        self.connection
            .lock()
            .map_err(|_| "mobile messaging store lock poisoned".to_string())?
            .query_row(
                "SELECT transition_id, command_id, transition_state
                 FROM messaging_mls_pending_transitions WHERE conversation_id = ?1",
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

    fn commit_interaction_event(
        &self,
        commit: &InteractionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        MessagingRepository::commit_interaction_event(self, commit)
    }

    fn commit_mls_application(
        &self,
        commit: &MlsApplicationReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.session_state.is_empty()
            || commit.membership_epoch < 0
            || commit.mls_epoch < 0
            || commit.projection.conversation_id != commit.conversation_id
            || commit.projection.event_id != commit.event_id
            || commit.projection.message_id.trim().is_empty()
            || commit.projection.sender_ptid.trim().is_empty()
            || commit.projection.sender_device_id.trim().is_empty()
            || commit.projection.committed_at_unix_ms <= 0
        {
            return Err("mobile messaging MLS application is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = MobileMessagingStore::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.projection.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            persist_mls_session(
                transaction,
                commit.conversation_id,
                commit.session_state,
                commit.membership_epoch,
                commit.mls_epoch,
                commit.consumed_at_unix_ms,
            )?;
            transaction
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms,
                        reply_to_message_id, thread_root_message_id
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'consumed', ?8, ?8, ?9, ?10)",
                    params![
                        commit.projection.conversation_id,
                        commit.projection.event_id,
                        commit.projection.event_sequence,
                        commit.projection.message_id,
                        commit.projection.sender_ptid,
                        commit.projection.sender_device_id,
                        commit.projection.plaintext,
                        commit.projection.committed_at_unix_ms,
                        commit.projection.reply_to_message_id.clone().unwrap_or_default(),
                        commit.projection.thread_root_message_id.clone().unwrap_or_default()
                    ],
                )
                .map_err(|error| error.to_string())?;
            persist_received_message_attachments(
                transaction,
                &commit.projection.message_id,
                &commit.projection.attachments,
            )?;
            index_message_search(
                transaction,
                commit.conversation_id,
                &commit.projection.message_id,
                &commit.projection.plaintext,
                &commit.projection.attachments,
            )?;
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.projection.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_mls_transition_receive(
        &self,
        commit: &MlsTransitionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.transition_id.trim().is_empty()
            || commit.session_state.is_empty()
            || commit.from_membership_epoch < 0
            || commit.to_membership_epoch < commit.from_membership_epoch
            || commit.from_mls_epoch < 0
            || commit.to_mls_epoch < commit.from_mls_epoch
        {
            return Err("mobile messaging MLS transition is incomplete".to_string());
        }
        let projection = commit.authority_projection;
        if !projection.active {
            return Err("mobile messaging MLS authority projection must be active".to_string());
        }
        validate_mls_projection(
            projection,
            commit.conversation_id,
            commit.to_membership_epoch,
            commit.to_mls_epoch,
        )?;
        self.with_transaction(|transaction| {
            let result = MobileMessagingStore::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                commit.allow_join_checkpoint,
            )?;
            persist_mls_session(
                transaction,
                commit.conversation_id,
                commit.session_state,
                commit.to_membership_epoch,
                commit.to_mls_epoch,
                commit.consumed_at_unix_ms,
            )?;
            if let Some(provider_pool) = commit.provider_pool_state {
                persist_mls_provider_pool(transaction, provider_pool, commit.consumed_at_unix_ms)?;
            }
            persist_mls_conversation(transaction, projection, commit.consumed_at_unix_ms)?;
            if commit.allow_join_checkpoint {
                transaction
                    .execute(
                        "DELETE FROM messaging_mls_retired_checkpoints
                         WHERE conversation_id = ?1",
                        params![commit.conversation_id],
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
                        commit.conversation_id,
                        commit.transition_id,
                        commit.event_id,
                        commit.event_sequence,
                        commit.transition_kind,
                        commit.from_membership_epoch,
                        commit.to_membership_epoch,
                        commit.from_mls_epoch,
                        commit.to_mls_epoch,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_mls_sender_transition(
        &self,
        commit: &MlsSenderTransitionReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        if commit.command_id.trim().is_empty()
            || commit.transition_id.trim().is_empty()
            || commit.session_state.is_empty()
            || commit.membership_epoch < 0
            || commit.mls_epoch < 0
        {
            return Err("mobile messaging MLS sender transition is incomplete".to_string());
        }
        let projection = commit.authority_projection;
        if !projection.active {
            return Err(
                "mobile messaging MLS sender authority projection must be active".to_string(),
            );
        }
        validate_mls_projection(
            projection,
            commit.conversation_id,
            commit.membership_epoch,
            commit.mls_epoch,
        )?;
        self.with_transaction(|transaction| {
            let result = MobileMessagingStore::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            let pending = transaction
                .query_row(
                    "SELECT transition_id, command_id
                     FROM messaging_mls_pending_transitions
                     WHERE conversation_id = ?1",
                    params![commit.conversation_id],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| {
                    "mobile messaging MLS pending transition is unavailable".to_string()
                })?;
            if pending
                != (
                    commit.transition_id.to_string(),
                    commit.command_id.to_string(),
                )
            {
                return Err("mobile messaging MLS pending transition binding mismatch".to_string());
            }
            persist_mls_session(
                transaction,
                commit.conversation_id,
                commit.session_state,
                commit.membership_epoch,
                commit.mls_epoch,
                commit.consumed_at_unix_ms,
            )?;
            persist_mls_conversation(transaction, projection, commit.consumed_at_unix_ms)?;
            for table in [
                "messaging_local_commands",
                "messaging_command_outbox",
                "messaging_command_attempts",
            ] {
                let changed = transaction
                    .execute(
                        &format!("UPDATE {table} SET state = 'committed' WHERE command_id = ?1"),
                        params![commit.command_id],
                    )
                    .map_err(|error| error.to_string())?;
                if changed != 1 {
                    return Err(
                        "mobile messaging MLS sender command transition mismatch".to_string()
                    );
                }
            }
            transaction
                .execute(
                    "UPDATE messaging_membership_intents SET state = 'committed'
                     WHERE command_id = ?1 AND state = 'prepared'",
                    params![commit.command_id],
                )
                .map_err(|error| error.to_string())?;
            let deleted = transaction
                .execute(
                    "DELETE FROM messaging_mls_pending_transitions
                     WHERE conversation_id = ?1 AND transition_id = ?2 AND command_id = ?3",
                    params![
                        commit.conversation_id,
                        commit.transition_id,
                        commit.command_id
                    ],
                )
                .map_err(|error| error.to_string())?;
            if deleted != 1 {
                return Err("mobile messaging MLS pending transition was not consumed".to_string());
            }
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }

    fn commit_mls_retirement(
        &self,
        commit: &MlsRetirementReceiveCommit<'_>,
    ) -> Result<ReceiveCommitResult, String> {
        validate_mls_projection(
            commit.projection,
            commit.conversation_id,
            commit.membership_epoch,
            commit.mls_epoch,
        )?;
        if commit.transition_id.trim().is_empty()
            || commit.endpoint_ptid.trim().is_empty()
            || commit.endpoint_device_id.trim().is_empty()
        {
            return Err("mobile messaging MLS retirement is incomplete".to_string());
        }
        self.with_transaction(|transaction| {
            let result = MobileMessagingStore::commit_claimed_item(
                transaction,
                commit.item_id,
                commit.event_id,
                commit.conversation_id,
                commit.lane_sequence,
                commit.consumer_epoch,
                commit.payload_sha256,
                commit.consumed_at_unix_ms,
            )?;
            if result == ReceiveCommitResult::AlreadyCommitted {
                return Ok(result);
            }
            validate_authority_event(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.previous_event_hash,
                false,
            )?;
            transaction
                .execute(
                    "DELETE FROM messaging_mls_groups WHERE conversation_id = ?1",
                    params![commit.conversation_id],
                )
                .map_err(|error| error.to_string())?;
            transaction
                .execute(
                    "DELETE FROM messaging_mls_pending_transitions WHERE conversation_id = ?1",
                    params![commit.conversation_id],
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
                        commit.conversation_id,
                        commit.transition_id,
                        commit.event_id,
                        commit.event_sequence,
                        commit.event_hash,
                        commit.endpoint_ptid,
                        commit.endpoint_device_id,
                        commit.membership_epoch,
                        commit.mls_epoch,
                        commit.consumed_at_unix_ms
                    ],
                )
                .map_err(|error| error.to_string())?;
            persist_mls_conversation(transaction, commit.projection, commit.consumed_at_unix_ms)?;
            finish_authority_receive(
                transaction,
                commit.conversation_id,
                commit.event_sequence,
                commit.event_hash,
                commit.event_id,
                commit.receipt_id,
                commit.receipt_bytes,
                commit.consumed_at_unix_ms,
            )?;
            Ok(result)
        })
    }
}

fn persist_local_command(
    transaction: &Transaction<'_>,
    command_id: &str,
    conversation_id: &str,
    command_bytes: &[u8],
    created_at_unix_ms: i64,
) -> Result<(), String> {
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
                command_id, conversation_id, command_bytes, state, attempt_count,
                next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', 0, ?4, '', ?4)",
            params![
                command_id,
                conversation_id,
                command_bytes,
                created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn validate_pending_sender(
    projection: &PendingSenderProjection<'_>,
    command_bytes: &[u8],
) -> Result<(), String> {
    if projection.command_id.trim().is_empty()
        || projection.conversation_id.trim().is_empty()
        || projection.conversation_kind <= 0
        || projection.message_id.trim().is_empty()
        || projection.sender_ptid.trim().is_empty()
        || projection.sender_device_id.trim().is_empty()
        || projection.delivery_plan_sha256.len() != 32
        || projection.private_content.is_empty()
        || projection.created_at_unix_ms <= 0
        || command_bytes.is_empty()
    {
        return Err("mobile messaging pending sender projection is incomplete".to_string());
    }
    let private_content = messaging_core::codec::private_content::decode_message_private_content(
        projection.private_content,
    )?;
    if private_content.text != projection.plaintext
        || private_content.attachments != projection.attachments
    {
        return Err(
            "mobile messaging pending sender private content does not match projection".to_string(),
        );
    }
    Ok(())
}

fn persist_pending_sender(
    transaction: &Transaction<'_>,
    command_bytes: &[u8],
    projection: &PendingSenderProjection<'_>,
) -> Result<(), String> {
    persist_local_command(
        transaction,
        projection.command_id,
        projection.conversation_id,
        command_bytes,
        projection.created_at_unix_ms,
    )?;
    let changed = transaction
        .execute(
            "INSERT INTO messaging_messages(
                conversation_id, conversation_kind, message_id, sender_ptid,
                sender_device_id, plaintext, reply_to_message_id,
                thread_root_message_id, delivery_state, attempt_count,
                next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'pending', 0, ?9, '', ?9
             )
             ON CONFLICT(conversation_id, message_id) DO UPDATE SET
                -- A re-prepare promotes a local draft to pending, but must
                -- never demote a row the authority has already promoted.
                delivery_state = CASE
                    WHEN messaging_messages.event_sequence IS NOT NULL
                        THEN messaging_messages.delivery_state
                    ELSE 'pending'
                END,
                conversation_kind=excluded.conversation_kind,
                last_error_code = CASE
                    WHEN messaging_messages.event_sequence IS NOT NULL
                        THEN messaging_messages.last_error_code
                    ELSE ''
                END
             WHERE messaging_messages.sender_ptid = excluded.sender_ptid
               AND messaging_messages.sender_device_id = excluded.sender_device_id
               AND messaging_messages.plaintext = excluded.plaintext
               AND messaging_messages.reply_to_message_id = excluded.reply_to_message_id
               AND messaging_messages.thread_root_message_id = excluded.thread_root_message_id",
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
    if changed != 1 {
        return Err(
            "mobile messaging pending logical message conflicts with existing draft".to_string(),
        );
    }
    persist_sender_message_attachments(transaction, projection.message_id, projection.attachments)?;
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
        return Err("mobile messaging staged attachment promotion mismatch".to_string());
    }
    transaction
        .execute(
            "INSERT INTO messaging_command_attempts(
                command_id, conversation_id, message_id,
                delivery_plan_sha256, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
            params![
                projection.command_id,
                projection.conversation_id,
                projection.message_id,
                projection.delivery_plan_sha256,
                projection.created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn persist_interaction_command(
    transaction: &Transaction<'_>,
    logical_intent_id: &str,
    replaces_command_id: Option<&str>,
    command_id: &str,
    conversation_id: &str,
    target_message_id: &str,
    interaction_kind: &str,
    edited_text: Option<&str>,
    command_bytes: &[u8],
    delivery_plan_sha256: &[u8],
    created_at_unix_ms: i64,
) -> Result<(), String> {
    let lineage_is_valid = match replaces_command_id {
        Some(replaced) => !replaced.trim().is_empty() && replaced != command_id,
        None => logical_intent_id == command_id,
    };
    if logical_intent_id.trim().is_empty()
        || !lineage_is_valid
        || command_id.trim().is_empty()
        || conversation_id.trim().is_empty()
        || target_message_id.trim().is_empty()
        || interaction_kind.trim().is_empty()
        || command_bytes.is_empty()
        || delivery_plan_sha256.len() != 32
        || created_at_unix_ms <= 0
        || (interaction_kind == "edit" && edited_text.is_none_or(|value| value.trim().is_empty()))
        || (interaction_kind != "edit" && edited_text.is_some())
    {
        return Err("mobile messaging interaction command is incomplete".to_string());
    }
    if let Some(replaced_command_id) = replaces_command_id {
        let replaced = transaction
            .query_row(
                "SELECT intent_id, conversation_id, target_message_id,
                        interaction_kind, edited_text, state
                 FROM messaging_interaction_intents
                 WHERE command_id = ?1",
                params![replaced_command_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| {
                "mobile messaging replaced interaction intent is unavailable".to_string()
            })?;
        if replaced.0 != logical_intent_id
            || replaced.1 != conversation_id
            || replaced.2 != target_message_id
            || replaced.3 != interaction_kind
            || replaced.4.as_deref() != edited_text
            || replaced.5 != "superseded"
        {
            return Err(
                "mobile messaging interaction replacement does not match intent".to_string(),
            );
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
            return Err("mobile messaging interaction replacement was not fenced".to_string());
        }
    }
    persist_local_command(
        transaction,
        command_id,
        conversation_id,
        command_bytes,
        created_at_unix_ms,
    )?;
    transaction
        .execute(
            "INSERT INTO messaging_command_attempts(
                command_id, conversation_id, message_id,
                delivery_plan_sha256, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, 'prepared', ?5)",
            params![
                command_id,
                conversation_id,
                target_message_id,
                delivery_plan_sha256,
                created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_interaction_intents(
                command_id, intent_id, replaces_command_id,
                conversation_id, target_message_id, interaction_kind,
                edited_text, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'prepared', ?8)",
            params![
                command_id,
                logical_intent_id,
                replaces_command_id.unwrap_or_default(),
                conversation_id,
                target_message_id,
                interaction_kind,
                edited_text,
                created_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn persist_mls_provider_pool(
    transaction: &Transaction<'_>,
    provider_pool_state: &[u8],
    updated_at_unix_ms: i64,
) -> Result<(), String> {
    if provider_pool_state.is_empty() || updated_at_unix_ms <= 0 {
        return Err("mobile messaging MLS provider pool is incomplete".to_string());
    }
    transaction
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

fn load_mls_provider_pool(connection: &Mutex<Connection>) -> Result<Option<Vec<u8>>, String> {
    connection
        .lock()
        .map_err(|_| "mobile messaging store lock poisoned".to_string())?
        .query_row(
            "SELECT provider_pool_state FROM messaging_mls_join_provider_pool WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())
}

fn validate_mls_projection(
    projection: &MlsConversationProjection,
    conversation_id: &str,
    membership_epoch: i64,
    mls_epoch: i64,
) -> Result<(), String> {
    if projection.conversation_id != conversation_id
        || projection.authority_station_id.trim().is_empty()
        || projection.federation_id.trim().is_empty()
        || projection.owner_ptid.trim().is_empty()
        || projection.membership_epoch != membership_epoch
        || projection.mls_epoch != mls_epoch
        || projection.members.is_empty()
        || membership_epoch < 0
        || mls_epoch < 0
    {
        return Err("mobile messaging MLS conversation projection is invalid".to_string());
    }
    Ok(())
}

fn persist_mls_conversation(
    transaction: &Transaction<'_>,
    projection: &MlsConversationProjection,
    updated_at_unix_ms: i64,
) -> Result<(), String> {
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
                projection.conversation_id,
                projection.authority_station_id,
                projection.federation_id,
                projection.kind,
                projection.name,
                projection.owner_ptid,
                projection.membership_epoch,
                projection.mls_epoch,
                projection.active,
                updated_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM messaging_conversation_members WHERE conversation_id = ?1",
            params![projection.conversation_id],
        )
        .map_err(|error| error.to_string())?;
    for member in &projection.members {
        if member.ptid.trim().is_empty() {
            return Err("mobile messaging MLS conversation member is invalid".to_string());
        }
        transaction
            .execute(
                "INSERT INTO messaging_conversation_members(
                    conversation_id, ptid, role, home_station_peer_id,
                    muted, muted_until_unix_ms, active
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
                params![
                    projection.conversation_id,
                    member.ptid,
                    member.role,
                    member.home_station_peer_id,
                    member.muted,
                    member.muted_until_unix_ms
                ],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn persist_direct_crypto(
    transaction: &Transaction<'_>,
    session: &DirectSession,
    new_skipped: &[DrSkippedMessageKey],
    consumed_skipped: Option<([u8; 32], u32)>,
    consumed_one_time_prekey_id: Option<i32>,
) -> Result<(), String> {
    session.key.validate()?;
    if let Some(prekey_id) = consumed_one_time_prekey_id {
        let changed = transaction
            .execute(
                "UPDATE messaging_one_time_prekeys
                 SET state = 'consumed'
                 WHERE prekey_id = ?1 AND state = 'available'",
                params![prekey_id],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging one-time prekey was not consumed".to_string());
        }
    }
    upsert_direct_session(transaction, session)?;
    for skipped in new_skipped {
        if skipped.session_id != session.session_id {
            return Err("mobile messaging skipped key belongs to another session".to_string());
        }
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
    if let Some((peer_pub, counter)) = consumed_skipped {
        transaction
            .execute(
                "DELETE FROM direct_skipped_message_keys
                 WHERE session_id = ?1 AND peer_ratchet_public_key = ?2 AND counter = ?3",
                params![session.session_id, peer_pub.as_slice(), i64::from(counter)],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn finish_direct_receive(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    event_sequence: i64,
    event_hash: &[u8],
    event_id: &str,
    receipt_id: &str,
    receipt_bytes: &[u8],
    _delivery_receipt_id: &str,
    _delivery_receipt_bytes: &[u8],
    now_unix_ms: i64,
) -> Result<(), String> {
    finish_authority_receive(
        transaction,
        conversation_id,
        event_sequence,
        event_hash,
        event_id,
        receipt_id,
        receipt_bytes,
        now_unix_ms,
    )?;
    Ok(())
}

fn finish_authority_receive(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    event_sequence: i64,
    event_hash: &[u8],
    event_id: &str,
    receipt_id: &str,
    receipt_bytes: &[u8],
    now_unix_ms: i64,
) -> Result<(), String> {
    if receipt_id.trim().is_empty() || receipt_bytes.is_empty() {
        return Err("mobile messaging consumption receipt is incomplete".to_string());
    }
    let recorded = transaction
        .execute(
            "INSERT INTO messaging_authority_events(
                conversation_id, event_id, event_sequence,
                event_hash, committed_at_unix_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                conversation_id,
                event_id,
                event_sequence,
                event_hash,
                now_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    if recorded != 1 {
        return Err("mobile messaging authority event hash was not persisted".to_string());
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
            params![conversation_id, event_sequence, event_hash, now_unix_ms],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO messaging_receipt_outbox(
                receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
             ) VALUES (?1, ?2, ?3, 'pending', ?4)",
            params![receipt_id, event_id, receipt_bytes, now_unix_ms],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn persist_mls_session(
    transaction: &Transaction<'_>,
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
        || updated_at_unix_ms <= 0
    {
        return Err("mobile messaging MLS session state is incomplete".to_string());
    }
    transaction
        .execute(
            "INSERT INTO messaging_mls_groups(
                conversation_id, session_state, membership_epoch, mls_epoch, updated_at_unix_ms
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
        return Err("mobile messaging expected authority head is invalid".to_string());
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
        return Err("mobile messaging authority head changed during send preparation".to_string());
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
        return Err("mobile messaging command transition identity is incomplete".to_string());
    }
    let row = transaction
        .query_row(
            "SELECT local.command_bytes, local.conversation_id, local.state,
                    outbox.command_bytes, outbox.state, outbox.attempt_count
             FROM messaging_local_commands local
             JOIN messaging_command_outbox outbox
               ON outbox.command_id = local.command_id
             WHERE local.command_id = ?1",
            params![command_id],
            |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Vec<u8>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "mobile messaging command transition state is unavailable".to_string())?;
    if row.0 != command_bytes || row.3 != command_bytes {
        return Err("mobile messaging command transition bytes mismatch".to_string());
    }
    Ok(CommandTransitionState {
        conversation_id: row.1,
        local_state: row.2,
        outbox_state: row.4,
        attempt_count: u32::try_from(row.5)
            .map_err(|_| "mobile messaging command attempt count is invalid".to_string())?,
    })
}

fn validate_member_authority_projection_commit(
    transaction: &Transaction<'_>,
    commit: &MemberAuthorityReceiveCommit<'_>,
) -> Result<bool, String> {
    let row = transaction
        .query_row(
            "SELECT command.command_bytes, intent.action, intent.target_ptid
             FROM messaging_local_commands command
             JOIN messaging_member_authority_intents intent
               ON intent.command_id = command.command_id
             WHERE command.command_id = ?1
               AND command.conversation_id = ?2
               AND intent.conversation_id = ?2",
            params![commit.command_id, commit.state.conversation_id],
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
    let Some(row) = row else {
        return Ok(false);
    };
    let command = ConversationMemberAuthorityCommand::decode(row.0.as_slice())
        .map_err(|_| "mobile messaging member-authority command bytes are invalid".to_string())?;
    if command.encode_to_vec() != row.0
        || command.command_id != commit.command_id
        || command.conversation_id != commit.state.conversation_id
        || command
            .operator
            .as_ref()
            .map(|operator| operator.ptid.as_str())
            != Some(commit.operator_ptid)
        || command
            .operator
            .as_ref()
            .map(|operator| operator.device_id.as_str())
            != Some(commit.operator_device_id)
        || command.action != commit.action
        || row.1 != commit.action
        || command.target_ptid != commit.target_ptid
        || row.2 != commit.target_ptid
        || command.authority_station_peer_id != commit.state.projection.authority_station_id
        || command.federation_id != commit.state.projection.federation_id
        || command.authority_sequence.saturating_add(1) != commit.state.event_sequence
        || command.authority_hash != commit.state.previous_event_hash
        || command.observed_membership_epoch.saturating_add(1)
            != commit.state.projection.membership_epoch
        || command.observed_mls_epoch != commit.state.projection.mls_epoch
    {
        return Err(
            "mobile messaging member-authority projection contradicts local intent".to_string(),
        );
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
        _ => return Err("mobile messaging non-message intent transition is invalid".to_string()),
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
    attempt_changes: usize,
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
            attempt_changes,
            pending_message_changes,
            transition_count,
            interaction_changes,
            non_message_changes,
        ),
        (1, 1, 0, 0, 0) | (1, 0, 1, 0, 0) | (1, 0, 0, 1, 0) | (1, 0, 0, 0, 1)
    ))
}

fn apply_accepted_command_result(
    transaction: &Transaction<'_>,
    command_id: &str,
) -> Result<(), String> {
    // The ordered sender event can commit first and remove its pending owner.
    // A later result must use the retained, fully committed command ledger.
    let already_committed = transaction
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM messaging_local_commands local
                JOIN messaging_command_outbox outbox
                  ON outbox.command_id = local.command_id
                 AND outbox.conversation_id = local.conversation_id
                 AND outbox.command_bytes = local.command_bytes
                JOIN messaging_command_attempts attempt
                  ON attempt.command_id = local.command_id
                 AND attempt.conversation_id = local.conversation_id
                WHERE local.command_id = ?1
                  AND local.state = 'committed'
                  AND outbox.state = 'committed'
                  AND attempt.state = 'committed'
             )",
            params![command_id],
            |row| row.get::<_, bool>(0),
        )
        .map_err(|error| error.to_string())?;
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
    let pending_changed = transaction
        .execute(
            "UPDATE messaging_messages AS pending
             SET delivery_state = CASE
                     WHEN pending.delivery_state IN ('delivered', 'read')
                         THEN pending.delivery_state
                     ELSE 'accepted'
                 END,
                 last_error_code = ''
             WHERE EXISTS (
                 SELECT 1 FROM messaging_command_attempts attempt
                 WHERE attempt.command_id = ?1
                   AND attempt.conversation_id = pending.conversation_id
                   AND attempt.message_id = pending.message_id
             )
               -- A row already promoted by the authority event is a retained
               -- owner, not a transition this result drives. Counting it would
               -- let a result fence an inconsistent ledger after promotion.
               AND CASE pending.delivery_state
                     WHEN 'read' THEN 3
                     WHEN 'delivered' THEN 2
                     WHEN 'accepted' THEN 1
                     ELSE 0
                   END < 1",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let interaction_changed = transaction
        .execute(
            "UPDATE messaging_interaction_intents
             SET state = 'committed'
             WHERE command_id = ?1",
            params![command_id],
        )
        .map_err(|error| error.to_string())?;
    let non_message_changed = transition_non_message_intents(transaction, command_id, "committed")?;
    if local_changed != 1
        || outbox_changed != 1
        || attempt_changed != 1
        || !(already_committed
            || pending_owner_transition_is_valid(
                transaction,
                command_id,
                attempt_changed,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )?)
    {
        return Err("mobile messaging accepted command result was not fenced".to_string());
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
            "UPDATE messaging_messages AS pending
             SET delivery_state = 'retry_wait',
                 next_attempt_at_unix_ms = ?2,
                 last_error_code = 'canonical_not_found'
             WHERE delivery_state = 'submitted'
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
        || !pending_owner_transition_is_valid(
            transaction,
            command_id,
            attempt_changed,
            pending_changed,
            interaction_changed,
            non_message_changed,
        )?
    {
        return Err("mobile messaging command retry reconciliation was not fenced".to_string());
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
        return Err("mobile messaging terminal command result is incomplete".to_string());
    }
    let terminal_state = if superseded { "superseded" } else { "failed" };
    let local_changed = transaction
        .execute(
            "UPDATE messaging_local_commands
             SET state = ?2
             WHERE command_id = ?1
               AND state IN ('prepared', 'submitted', ?2)",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let outbox_changed = transaction
        .execute(
            "UPDATE messaging_command_outbox
             SET state = ?2, last_error_code = ?3
             WHERE command_id = ?1
               AND state IN ('pending', 'retry_wait', 'submitted', ?2)",
            params![command_id, terminal_state, error_code],
        )
        .map_err(|error| error.to_string())?;
    let attempt_changed = transaction
        .execute(
            "UPDATE messaging_command_attempts
             SET state = ?2
             WHERE command_id = ?1
               AND state IN ('prepared', 'retry_wait', 'submitted', ?2)",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let pending_message_state = if superseded { "draft" } else { "failed" };
    let pending_changed = transaction
        .execute(
            "UPDATE messaging_messages AS pending
             SET delivery_state = ?2, last_error_code = ?3
             WHERE delivery_state IN ('pending', 'retry_wait', 'submitted')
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
               AND state IN ('prepared', 'retry_wait', 'submitted')",
            params![command_id, terminal_state],
        )
        .map_err(|error| error.to_string())?;
    let non_message_changed =
        transition_non_message_intents(transaction, command_id, terminal_state)?;
    let membership_changed = if superseded {
        transaction.execute(
            "UPDATE messaging_membership_intents
             SET state = 'superseded', command_id = ''
             WHERE command_id = ?1 AND state = 'prepared'",
            params![command_id],
        )
    } else {
        transaction.execute(
            "UPDATE messaging_membership_intents
             SET state = 'failed'
             WHERE command_id = ?1 AND state = 'prepared'",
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
    if local_changed != 1
        || outbox_changed != 1
        || (!already_terminal
            && !(pending_owner_transition_is_valid(
                transaction,
                command_id,
                attempt_changed,
                pending_changed,
                interaction_changed,
                non_message_changed,
            )? || (pending_transition_deleted == 1 && membership_changed <= 1)))
    {
        return Err("mobile messaging terminal command result was not fenced".to_string());
    }
    Ok(())
}

fn create_mobile_messaging_adapter_schema(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch("BEGIN IMMEDIATE;")
        .map_err(|error| error.to_string())?;
    let migration = (|| {
        connection
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS messaging_conversation_command_intents (
                    command_id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    intent_kind TEXT NOT NULL
                        CHECK(intent_kind IN ('update', 'dissolve')),
                    state TEXT NOT NULL,
                    created_at_unix_ms INTEGER NOT NULL,
                    FOREIGN KEY(command_id)
                        REFERENCES messaging_local_commands(command_id)
                 );
                 CREATE INDEX IF NOT EXISTS idx_messaging_conversation_command_intents_pending
                    ON messaging_conversation_command_intents(state, created_at_unix_ms);
                 CREATE TABLE IF NOT EXISTS messaging_member_authority_intents (
                    command_id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    action INTEGER NOT NULL,
                    target_ptid TEXT NOT NULL,
                    state TEXT NOT NULL,
                    created_at_unix_ms INTEGER NOT NULL,
                    FOREIGN KEY(command_id)
                        REFERENCES messaging_local_commands(command_id)
                 );
                 CREATE INDEX IF NOT EXISTS idx_messaging_member_authority_intents_pending
                    ON messaging_member_authority_intents(state, created_at_unix_ms);",
            )
            .map_err(|error| error.to_string())
    })();
    match migration {
        Ok(()) => connection
            .execute_batch("COMMIT;")
            .map_err(|error| error.to_string()),
        Err(error) => {
            let rollback = connection.execute_batch("ROLLBACK;");
            match rollback {
                Ok(()) => Err(error),
                Err(rollback_error) => Err(format!(
                    "{error}; rollback Mobile messaging adapter migration: {rollback_error}"
                )),
            }
        }
    }
}

fn validate_conversation_mutation_readback(
    commit: &ConversationMutationReceiveCommit<'_>,
    intent_kind: &str,
    command_bytes: &[u8],
) -> Result<(), String> {
    let command = ChatCommand::decode(command_bytes)
        .map_err(|_| "mobile messaging Conversation command bytes are invalid".to_string())?;
    if command.command_id != commit.command_id || command.conversation_id != commit.conversation_id
    {
        return Err("mobile messaging Conversation command readback binding mismatch".to_string());
    }
    let matches = match (&commit.mutation, command.payload.as_ref()) {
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
        return Err("mobile messaging Conversation command readback mismatch".to_string());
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
    let mut session_ids = std::collections::HashSet::with_capacity(advances.len());
    let mut peer_keys = std::collections::HashSet::with_capacity(advances.len());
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
            return Err("mobile messaging Direct session advance binding mismatch".to_string());
        }

        match advance.previous.as_ref() {
            Some(previous) => {
                if previous.session_id != advanced.session_id
                    || previous.key != advanced.key
                    || !previous.established
                {
                    return Err(
                        "mobile messaging Direct previous session binding mismatch".to_string()
                    );
                }
                let current =
                    load_direct_session(transaction, &advanced.session_id)?.ok_or_else(|| {
                        "mobile messaging Direct previous session disappeared".to_string()
                    })?;
                if !direct_session_state_matches(&current, previous) {
                    return Err(
                        "mobile messaging Direct session changed during send preparation"
                            .to_string(),
                    );
                }
            }
            None => {
                if advance.session_init.is_none() {
                    return Err(
                        "mobile messaging Direct new session requires bootstrap bytes".to_string(),
                    );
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
                        "mobile messaging Direct new session conflicts with durable state"
                            .to_string(),
                    );
                }
            }
        }

        upsert_direct_session(transaction, advanced)?;
        if let Some(init_bytes) = advance.session_init.as_ref() {
            if init_bytes.is_empty() {
                return Err("mobile messaging Direct session init is empty".to_string());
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
                return Err(
                    "mobile messaging Direct session init conflicts with stored bytes".to_string(),
                );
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

fn encode_voice_note_column(voice_note: Option<&VoiceNoteMetadata>) -> Vec<u8> {
    voice_note.map(Message::encode_to_vec).unwrap_or_default()
}

fn decode_voice_note_column(
    bytes: Vec<u8>,
    column_index: usize,
) -> rusqlite::Result<Option<VoiceNoteMetadata>> {
    if bytes.is_empty() {
        return Ok(None);
    }
    VoiceNoteMetadata::decode(bytes.as_slice())
        .map(Some)
        .map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                column_index,
                rusqlite::types::Type::Blob,
                Box::new(error),
            )
        })
}

fn persist_received_message_attachments(
    transaction: &Connection,
    message_id: &str,
    attachments: &[AttachmentPlaintextMetadata],
) -> Result<(), String> {
    persist_message_attachments(transaction, message_id, attachments, "remote")
}

fn persist_sender_message_attachments(
    transaction: &Connection,
    message_id: &str,
    attachments: &[AttachmentPlaintextMetadata],
) -> Result<(), String> {
    persist_message_attachments(transaction, message_id, attachments, "local")
}

fn persist_message_attachments(
    transaction: &Connection,
    message_id: &str,
    attachments: &[AttachmentPlaintextMetadata],
    initial_availability_state: &str,
) -> Result<(), String> {
    if !matches!(initial_availability_state, "remote" | "local") {
        return Err("mobile messaging attachment availability state is invalid".to_string());
    }
    for attachment in attachments {
        messaging_core::codec::private_content::validate_attachment_plaintext_metadata(attachment)?;
        let object = attachment
            .object
            .as_ref()
            .ok_or_else(|| "mobile messaging attachment descriptor is missing".to_string())?;
        let changed = transaction
            .execute(
                "INSERT INTO messaging_attachment_projections(
                    message_id, attachment_id, object_id, storage_ref,
                    filename, mime_type, content_kind, duration_ms,
                    plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                    voice_note_bytes,
                    availability_state, local_cache_path
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                    ?14, ?15, NULL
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
                   AND messaging_attachment_projections.descriptor_bytes = excluded.descriptor_bytes
                   AND messaging_attachment_projections.voice_note_bytes = excluded.voice_note_bytes",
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
                        .map_err(|_| "mobile messaging attachment size exceeds i64")?,
                    attachment.plaintext_sha256,
                    attachment.object_key,
                    attachment.base_nonce,
                    object.encode_to_vec(),
                    encode_voice_note_column(attachment.voice_note.as_ref()),
                    initial_availability_state,
                ],
            )
            .map_err(|error| error.to_string())?;
        if changed != 1 {
            return Err("mobile messaging attachment projection conflicts".to_string());
        }
    }
    Ok(())
}

fn index_message_search(
    connection: &Connection,
    conversation_id: &str,
    message_id: &str,
    plaintext: &str,
    attachments: &[messaging_core::proto::chat::AttachmentPlaintextMetadata],
) -> Result<(), String> {
    connection
        .execute(
            "DELETE FROM messaging_message_search_fts
             WHERE conversation_id = ?1 AND message_id = ?2",
            params![conversation_id, message_id],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT INTO messaging_message_search_fts(
                conversation_id, message_id, plaintext, attachment_filenames
             ) VALUES (?1, ?2, ?3, ?4)",
            params![
                conversation_id,
                message_id,
                search_core::tokenize(plaintext).join(" "),
                search_core::tokenize(
                    &attachments
                        .iter()
                        .map(|attachment| attachment.filename.as_str())
                        .collect::<Vec<_>>()
                        .join("\n")
                )
                .join(" ")
            ],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn load_pending_attachments(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let mut statement = connection
        .prepare(
            "SELECT attachment_id, filename, mime_type, plaintext_size,
                    plaintext_sha256, object_key, base_nonce, content_kind,
                    duration_ms, descriptor_bytes, voice_note_bytes
             FROM messaging_attachment_projections
             WHERE message_id = ?1 ORDER BY attachment_id",
        )
        .map_err(|error| error.to_string())?;
    let attachments = statement
        .query_map(params![message_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Vec<u8>>(4)?,
                row.get::<_, Vec<u8>>(5)?,
                row.get::<_, Vec<u8>>(6)?,
                row.get::<_, i32>(7)?,
                row.get::<_, i64>(8)?,
                row.get::<_, Vec<u8>>(9)?,
                row.get::<_, Vec<u8>>(10)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .map(|row| {
            let row = row.map_err(|error| error.to_string())?;
            Ok(AttachmentPlaintextMetadata {
                attachment_id: row.0,
                filename: row.1,
                mime_type: row.2,
                plaintext_size: u64::try_from(row.3)
                    .map_err(|_| "mobile messaging attachment size is invalid")?,
                plaintext_sha256: row.4,
                object_key: row.5,
                base_nonce: row.6,
                content_kind: row.7,
                duration_ms: u32::try_from(row.8)
                    .map_err(|_| "mobile messaging attachment duration is invalid")?,
                object: Some(
                    messaging_core::proto::chat::EncryptedObjectDescriptor::decode(
                        row.9.as_slice(),
                    )
                    .map_err(|_| "mobile messaging attachment descriptor is invalid".to_string())?,
                ),
                voice_note: decode_voice_note_column(row.10, 10)
                    .map_err(|error| error.to_string())?,
            })
        })
        .collect();
    attachments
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
                    draft.duration_ms, draft.descriptor_bytes, draft.voice_note_bytes
             FROM messaging_attachment_drafts draft
             JOIN messaging_attachment_transfers transfer
               ON transfer.attachment_id = draft.attachment_id
             WHERE draft.message_id = ?1
               AND draft.descriptor_bytes IS NOT NULL
               AND transfer.state = ?2
             ORDER BY draft.attachment_id",
        )
        .map_err(|error| error.to_string())?;
    let attachments = statement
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
                    content_kind: row.get(7)?,
                    duration_ms: row.get::<_, i64>(8)?.try_into().map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            8,
                            rusqlite::types::Type::Integer,
                            Box::new(error),
                        )
                    })?,
                    object: Some(object),
                    voice_note: decode_voice_note_column(row.get(10)?, 10)?,
                })
            },
        )
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    if attachments.len() != total as usize {
        return Err("mobile messaging attachment uploads are not complete".to_string());
    }
    for attachment in &attachments {
        messaging_core::codec::private_content::validate_attachment_plaintext_metadata(attachment)?;
    }
    Ok(attachments)
}

fn load_pending_message_attachments(
    connection: &Connection,
    message_id: &str,
) -> Result<Vec<AttachmentPlaintextMetadata>, String> {
    let canonical = load_pending_attachments(connection, message_id)?;
    if !canonical.is_empty() {
        return Ok(canonical);
    }
    load_staged_attachment_metadata(connection, message_id)
}

fn fts_phrase_query(query: &str) -> Result<String, String> {
    search_core::build_match_expression(query).map_err(|error| error.to_string())
}

fn conversation_message_from_row(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConversationMessageProjection> {
    // Shared name-based UNION timeline mapping. Mobile's CTE omits
    // mentions_json, which the kernel treats as an optional column (empty).
    // Mobile intentionally does not render sender verdict in this scope; the
    // union shape therefore leaves verdict facts zero/None.
    messaging_core::store::map_union_timeline_row(row)
}

const MESSAGE_PIN_QUERY: &str = "SELECT actor_ptid, pinned_at_unix_ms
     FROM message_pins
     WHERE conversation_id = ?1 AND message_id = ?2";

fn enrich_message_projections(
    connection: &Connection,
    conversation_id: &str,
    messages: &mut [ConversationMessageProjection],
) -> Result<(), String> {
    let mut pin_statement = connection
        .prepare(MESSAGE_PIN_QUERY)
        .map_err(|error| error.to_string())?;
    for message in messages {
        if !message.retracted {
            message.attachments =
                load_pending_message_attachments(connection, &message.message_id)?;
        }
        message.reactions = load_reactions_for_message(connection, &message.message_id)?;
        message.read_by_ptids = load_readers_for_message(
            connection,
            conversation_id,
            message.event_sequence,
            &message.sender_ptid,
        )?;
        if let Some((actor_ptid, pinned_at_unix_ms)) = pin_statement
            .query_row(params![conversation_id, message.message_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })
            .optional()
            .map_err(|error| error.to_string())?
        {
            message.pinned_by_ptid = Some(actor_ptid);
            message.pinned_at_unix_ms = Some(pinned_at_unix_ms);
        }
    }
    Ok(())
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
             ORDER BY created_at_unix_ms ASC, actor_ptid ASC, reaction ASC",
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

fn upsert_direct_session(connection: &Connection, session: &DirectSession) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO direct_sessions(
                session_id, conversation_id, self_ptid, self_device_id,
                peer_ptid, peer_device_id, generation, protocol_version,
                established, peer_identity_key, root_key, self_private_key,
                self_public_key, peer_ratchet_public_key, send_chain_key,
                receive_chain_key, send_counter, receive_counter,
                previous_counter, updated_at_unix_ms
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20
             )
             ON CONFLICT(session_id) DO UPDATE SET
                root_key=excluded.root_key,
                self_private_key=excluded.self_private_key,
                self_public_key=excluded.self_public_key,
                peer_ratchet_public_key=excluded.peer_ratchet_public_key,
                send_chain_key=excluded.send_chain_key,
                receive_chain_key=excluded.receive_chain_key,
                send_counter=excluded.send_counter,
                receive_counter=excluded.receive_counter,
                previous_counter=excluded.previous_counter,
                established=excluded.established,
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
                session.established,
                session.peer_identity_key.as_slice(),
                session.ratchet.root_key.as_slice(),
                session.ratchet.self_priv.as_slice(),
                session.ratchet.self_pub.as_slice(),
                session
                    .ratchet
                    .peer_pub
                    .as_ref()
                    .map(|value| value.as_slice()),
                session
                    .ratchet
                    .send_chain_key
                    .as_ref()
                    .map(|value| value.as_slice()),
                session
                    .ratchet
                    .recv_chain_key
                    .as_ref()
                    .map(|value| value.as_slice()),
                i64::from(session.ratchet.n_send),
                i64::from(session.ratchet.n_recv),
                i64::from(session.ratchet.n_prev),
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
            "SELECT conversation_id, self_ptid, self_device_id, peer_ptid,
                    peer_device_id, generation, protocol_version, established,
                    peer_identity_key, root_key, self_private_key, self_public_key,
                    peer_ratchet_public_key, send_chain_key, receive_chain_key,
                    send_counter, receive_counter, previous_counter, updated_at_unix_ms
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
                    row.get::<_, bool>(7)?,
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
    let optional_key = |label: &str, value: Option<Vec<u8>>| {
        value.map(|bytes| fixed_key(label, bytes)).transpose()
    };
    Ok(Some(DirectSession {
        session_id: session_id.to_string(),
        key: DirectSessionKey::new(
            row.0,
            CryptoEndpoint {
                ptid: row.1,
                device_id: row.2,
            },
            CryptoEndpoint {
                ptid: row.3,
                device_id: row.4,
            },
            u64::try_from(row.5).map_err(|_| "invalid session generation")?,
        )?,
        protocol_version: u32::try_from(row.6).map_err(|_| "invalid protocol version")?,
        established: row.7,
        peer_identity_key: fixed_key("peer identity key", row.8)?,
        ratchet: DrSessionState {
            session_id: session_id.to_string(),
            root_key: fixed_key("root key", row.9)?,
            self_priv: fixed_key("self private key", row.10)?,
            self_pub: fixed_key("self public key", row.11)?,
            peer_pub: optional_key("peer ratchet public key", row.12)?,
            send_chain_key: optional_key("send chain key", row.13)?,
            recv_chain_key: optional_key("receive chain key", row.14)?,
            n_send: u32::try_from(row.15).map_err(|_| "invalid send counter")?,
            n_recv: u32::try_from(row.16).map_err(|_| "invalid receive counter")?,
            n_prev: u32::try_from(row.17).map_err(|_| "invalid previous counter")?,
        },
        updated_at_unix_ms: row.18,
    }))
}

fn fixed_key(label: &str, value: Vec<u8>) -> Result<[u8; 32], String> {
    value
        .try_into()
        .map_err(|_| format!("mobile messaging {label} has invalid length"))
}

fn hex_bytes(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        encoded.push(HEX[(byte >> 4) as usize] as char);
        encoded.push(HEX[(byte & 0x0f) as usize] as char);
    }
    encoded
}

fn validate_authority_event(
    transaction: &Transaction<'_>,
    conversation_id: &str,
    event_sequence: i64,
    event_hash: &[u8],
    previous_event_hash: &[u8],
    allow_join_checkpoint: bool,
) -> Result<(), String> {
    if event_sequence <= 0 || event_hash.len() != 32 {
        return Err("mobile messaging authority event is incomplete".to_string());
    }
    let head = transaction
        .query_row(
            "SELECT event_sequence, event_hash FROM messaging_authority_heads
             WHERE conversation_id = ?1",
            params![conversation_id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    match head {
        None if (event_sequence == 1 && previous_event_hash.is_empty())
            || allow_join_checkpoint =>
        {
            Ok(())
        }
        Some((sequence, hash))
            if event_sequence == sequence + 1 && previous_event_hash == hash.as_slice() =>
        {
            Ok(())
        }
        Some((sequence, hash))
            if allow_join_checkpoint && event_sequence > sequence.saturating_add(1) =>
        {
            let retired = transaction
                .query_row(
                    "SELECT retirement_sequence, retirement_hash
                     FROM messaging_mls_retired_checkpoints
                     WHERE conversation_id = ?1",
                    params![conversation_id],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if retired.is_some_and(|(retirement_sequence, retirement_hash)| {
                retirement_sequence == sequence && retirement_hash == hash
            }) {
                Ok(())
            } else {
                Err(
                    "mobile messaging MLS rejoin checkpoint does not match retired state"
                        .to_string(),
                )
            }
        }
        _ => Err("mobile messaging authority event chain is not contiguous".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use messaging_core::codec::private_content::{encode_message_private_content, MessageMentions};
    use messaging_core::codec::verification::delivery_commitment;
    use messaging_core::contracts::{
        ConversationAuthorityMemberProjection, DirectMessageContent, MlsMessageProjection,
    };
    use messaging_core::identity::{
        generate_fresh_device_identity, generate_fresh_device_identity_for_device,
    };
    use messaging_core::inbox::{ClaimedItemConsumer, PublicEventProcessor};
    use messaging_core::proto::actor_device_from_chat_endpoint;
    use messaging_core::proto::chat::{
        conversation_event, AttachmentContentKind, AttachmentEncryptionSuite,
        AttachmentNonceStrategy, ConversationAuthorityMember, ConversationAuthoritySnapshot,
        ConversationEvent, ConversationKind, ConversationMemberAuthorityAction,
        ConversationMemberAuthorityCommittedFact, CryptoEndpoint as ProtoCryptoEndpoint,
        DeviceConsumptionReceipt, DeviceEventDelivery, DeviceInboxPayloadType,
        DurableDeviceInboxItem, MemberRole, PreparedEndpointPayloadKind, PublicEventMarker,
    };
    use std::sync::Arc;

    fn store() -> MobileMessagingStore {
        MobileMessagingStore::in_memory().unwrap()
    }

    fn authority_member(ptid: &str, role: i32) -> ConversationAuthorityMemberProjection {
        ConversationAuthorityMemberProjection {
            ptid: ptid.to_string(),
            role,
            home_station_peer_id: "station-1".to_string(),
            muted: false,
            muted_until_unix_ms: None,
        }
    }

    fn test_now() -> i64 {
        20
    }

    fn seed_group_conversation(store: &MobileMessagingStore) -> [u8; 32] {
        let payload_hash = [3u8; 32];
        let authority_hash = [4u8; 32];
        MessagingRepository::persist_claimed_item(
            store,
            "group-genesis-item",
            "group-genesis-event",
            "conversation-group",
            1,
            1,
            &payload_hash,
            b"group-genesis",
            10,
        )
        .unwrap();
        let projection = ConversationProjection {
            conversation_id: "conversation-group".into(),
            authority_station_id: "station-authority".into(),
            federation_id: "federation-1".into(),
            kind: 2,
            name: "Original".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![
                authority_member("ptid:alice", MemberRole::Owner as i32),
                authority_member("ptid:bob", MemberRole::Member as i32),
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 10,
        };
        store
            .commit_conversation_state(&ConversationStateReceiveCommit {
                item_id: "group-genesis-item",
                event_id: "group-genesis-event",
                conversation_id: "conversation-group",
                event_sequence: 1,
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &payload_hash,
                event_hash: &authority_hash,
                previous_event_hash: &[],
                projection: &projection,
                receipt_id: "group-genesis-receipt",
                receipt_bytes: b"group-genesis-receipt",
                consumed_at_unix_ms: 11,
            })
            .unwrap();
        authority_hash
    }

    #[test]
    fn member_authority_event_projects_complete_snapshot_and_head() {
        let store = Arc::new(store());
        let previous_hash = seed_group_conversation(store.as_ref());
        let recipient = ProtoCryptoEndpoint {
            ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        let member_command = ConversationMemberAuthorityCommand {
            version: 1,
            command_id: "member-authority-command".to_string(),
            conversation_id: "conversation-group".to_string(),
            operator: Some(recipient.clone()),
            target_ptid: "ptid:bob".to_string(),
            action: ConversationMemberAuthorityAction::UpdateMember as i32,
            role: Some(MemberRole::Admin as i32),
            muted: Some(true),
            muted_until: Some(prost_types::Timestamp {
                seconds: 60,
                nanos: 0,
            }),
            federation_id: "federation-1".to_string(),
            authority_station_peer_id: "station-authority".to_string(),
            authority_epoch: 7,
            authority_sequence: 1,
            authority_hash: previous_hash.to_vec(),
            observed_membership_epoch: 1,
            observed_mls_epoch: 1,
            client_timestamp: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            deadline: Some(prost_types::Timestamp {
                seconds: 301,
                nanos: 0,
            }),
        };
        store
            .persist_member_authority_command(&member_command)
            .unwrap();
        assert_eq!(
            store
                .next_command(1_000)
                .unwrap()
                .expect("member-authority command")
                .command_bytes,
            member_command.encode_to_vec(),
        );
        let bob_muted_until = prost_types::Timestamp {
            seconds: 60,
            nanos: 0,
        };
        let snapshot = ConversationAuthoritySnapshot {
            kind: ConversationKind::Group as i32,
            name: "Original".to_string(),
            owner_ptid: "ptid:alice".to_string(),
            active_members: vec![
                ConversationAuthorityMember {
                    ptid: "ptid:alice".to_string(),
                    role: "owner".to_string(),
                    home_station_peer_id: "station-1".to_string(),
                    ..Default::default()
                },
                ConversationAuthorityMember {
                    ptid: "ptid:bob".to_string(),
                    role: "admin".to_string(),
                    home_station_peer_id: "station-2".to_string(),
                    muted: true,
                    muted_until: Some(bob_muted_until.clone()),
                },
            ],
            active_endpoints: vec![
                recipient.clone(),
                ProtoCryptoEndpoint {
                    ptid: "ptid:bob".to_string(),
                    device_id: "bob-device".to_string(),
                },
            ],
            membership_epoch: 2,
            mls_epoch: 1,
            federation_id: "federation-1".to_string(),
            authority_epoch: 7,
            ..Default::default()
        };
        let marker = PublicEventMarker {
            conversation_id: "conversation-group".to_string(),
            event_id: "member-authority-event".to_string(),
            command_id: "member-authority-command".to_string(),
            sending_endpoint: Some(recipient.clone()),
        };
        let endpoint_payload = marker.encode_to_vec();
        let endpoint_payload_sha256 = Sha256::digest(&endpoint_payload).to_vec();
        let mut event = ConversationEvent {
            event_id: marker.event_id.clone(),
            conversation_id: marker.conversation_id.clone(),
            sequence: 2,
            command_id: marker.command_id.clone(),
            actor: Some(recipient.clone()),
            previous_hash: previous_hash.to_vec(),
            committed_at: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            membership_epoch: 2,
            mls_epoch: 1,
            authority_station_peer_id: "station-authority".to_string(),
            payload: Some(conversation_event::Payload::MemberAuthorityCommitted(
                ConversationMemberAuthorityCommittedFact {
                    action: ConversationMemberAuthorityAction::UpdateMember as i32,
                    target_ptid: "ptid:bob".to_string(),
                    role: Some(MemberRole::Admin as i32),
                    muted: Some(true),
                    muted_until: Some(bob_muted_until),
                    previous_owner_ptid: "ptid:alice".to_string(),
                    owner_ptid: "ptid:alice".to_string(),
                    from_membership_epoch: 1,
                    to_membership_epoch: 2,
                    post_state: Some(snapshot),
                },
            )),
            ..Default::default()
        };
        let commitment = delivery_commitment(
            &event.conversation_id,
            &event.event_id,
            &recipient.ptid,
            &recipient.device_id,
            PreparedEndpointPayloadKind::PublicEvent,
            &endpoint_payload_sha256,
        );
        event.delivery_commitments = vec![commitment.to_vec()];
        event.event_hash = Sha256::digest(event.encode_to_vec()).to_vec();
        let delivery = DeviceEventDelivery {
            event: Some(event.clone()),
            recipient: Some(recipient.clone()),
            payload_kind: PreparedEndpointPayloadKind::PublicEvent as i32,
            endpoint_payload,
            endpoint_payload_sha256,
            delivery_commitment: commitment.to_vec(),
            sender_actor_identity_public_key: vec![1; 32],
        };
        let opaque_payload = delivery.encode_to_vec();
        let item = DurableDeviceInboxItem {
            item_id: "member-authority-item".to_string(),
            recipient: Some(actor_device_from_chat_endpoint(&recipient)),
            lane_sequence: 2,
            event_id: event.event_id.clone(),
            conversation_id: event.conversation_id.clone(),
            idempotency_key: format!("event:{}", event.event_id),
            payload_type: DeviceInboxPayloadType::ConversationEvent as i32,
            opaque_payload: opaque_payload.clone(),
            payload_sha256: Sha256::digest(&opaque_payload).to_vec(),
            ..Default::default()
        };
        let processor = PublicEventProcessor::new(
            store.clone(),
            CryptoEndpoint::new("ptid:alice", "alice-device").unwrap(),
            test_now,
        )
        .unwrap();

        processor.consume(&item, 1).unwrap();
        let projected = store
            .mobile_member_authority_projection("conversation-group")
            .unwrap()
            .unwrap();

        assert_eq!(projected.authority_sequence, 2);
        assert_eq!(projected.authority_hash, event.event_hash);
        assert_eq!(projected.conversation.owner_ptid, "ptid:alice");
        assert_eq!(projected.conversation.membership_epoch, 2);
        assert_eq!(projected.conversation.mls_epoch, 1);
        assert_eq!(
            store
                .command_status("member-authority-command")
                .unwrap()
                .expect("member-authority command status")
                .state,
            "committed",
        );
        assert_eq!(
            projected.conversation.members[1],
            ConversationAuthorityMemberProjection {
                ptid: "ptid:bob".to_string(),
                role: MemberRole::Admin as i32,
                home_station_peer_id: "station-2".to_string(),
                muted: true,
                muted_until_unix_ms: Some(60_000),
            },
        );
        assert_eq!(
            processor.consume(&item, 1),
            Ok(()),
            "exact replay must be idempotent",
        );

        let transfer_marker = PublicEventMarker {
            conversation_id: "conversation-group".to_string(),
            event_id: "ownership-transfer-event".to_string(),
            command_id: "ownership-transfer-command".to_string(),
            sending_endpoint: Some(recipient.clone()),
        };
        let transfer_payload = transfer_marker.encode_to_vec();
        let transfer_payload_sha256 = Sha256::digest(&transfer_payload).to_vec();
        let mut transfer_event = ConversationEvent {
            event_id: transfer_marker.event_id.clone(),
            conversation_id: transfer_marker.conversation_id.clone(),
            sequence: 3,
            command_id: transfer_marker.command_id.clone(),
            actor: Some(recipient.clone()),
            previous_hash: event.event_hash.clone(),
            committed_at: Some(prost_types::Timestamp {
                seconds: 2,
                nanos: 0,
            }),
            membership_epoch: 3,
            mls_epoch: 1,
            authority_station_peer_id: "station-authority".to_string(),
            payload: Some(conversation_event::Payload::MemberAuthorityCommitted(
                ConversationMemberAuthorityCommittedFact {
                    action: ConversationMemberAuthorityAction::TransferOwnership as i32,
                    target_ptid: "ptid:bob".to_string(),
                    role: Some(MemberRole::Owner as i32),
                    muted: Some(false),
                    muted_until: None,
                    previous_owner_ptid: "ptid:alice".to_string(),
                    owner_ptid: "ptid:bob".to_string(),
                    from_membership_epoch: 2,
                    to_membership_epoch: 3,
                    post_state: Some(ConversationAuthoritySnapshot {
                        kind: ConversationKind::Group as i32,
                        name: "Original".to_string(),
                        owner_ptid: "ptid:bob".to_string(),
                        active_members: vec![
                            ConversationAuthorityMember {
                                ptid: "ptid:alice".to_string(),
                                role: "admin".to_string(),
                                home_station_peer_id: "station-1".to_string(),
                                ..Default::default()
                            },
                            ConversationAuthorityMember {
                                ptid: "ptid:bob".to_string(),
                                role: "owner".to_string(),
                                home_station_peer_id: "station-2".to_string(),
                                ..Default::default()
                            },
                        ],
                        active_endpoints: vec![
                            recipient.clone(),
                            ProtoCryptoEndpoint {
                                ptid: "ptid:bob".to_string(),
                                device_id: "bob-device".to_string(),
                            },
                        ],
                        membership_epoch: 3,
                        mls_epoch: 1,
                        federation_id: "federation-1".to_string(),
                        authority_epoch: 7,
                        ..Default::default()
                    }),
                },
            )),
            ..Default::default()
        };
        let transfer_commitment = delivery_commitment(
            &transfer_event.conversation_id,
            &transfer_event.event_id,
            &recipient.ptid,
            &recipient.device_id,
            PreparedEndpointPayloadKind::PublicEvent,
            &transfer_payload_sha256,
        );
        transfer_event.delivery_commitments = vec![transfer_commitment.to_vec()];
        transfer_event.event_hash = Sha256::digest(transfer_event.encode_to_vec()).to_vec();
        let transfer_delivery = DeviceEventDelivery {
            event: Some(transfer_event.clone()),
            recipient: Some(recipient.clone()),
            payload_kind: PreparedEndpointPayloadKind::PublicEvent as i32,
            endpoint_payload: transfer_payload,
            endpoint_payload_sha256: transfer_payload_sha256,
            delivery_commitment: transfer_commitment.to_vec(),
            sender_actor_identity_public_key: vec![1; 32],
        };
        let transfer_bytes = transfer_delivery.encode_to_vec();
        let transfer_item = DurableDeviceInboxItem {
            item_id: "ownership-transfer-item".to_string(),
            recipient: Some(actor_device_from_chat_endpoint(&recipient)),
            lane_sequence: 3,
            event_id: transfer_event.event_id.clone(),
            conversation_id: transfer_event.conversation_id.clone(),
            idempotency_key: format!("event:{}", transfer_event.event_id),
            payload_type: DeviceInboxPayloadType::ConversationEvent as i32,
            opaque_payload: transfer_bytes.clone(),
            payload_sha256: Sha256::digest(&transfer_bytes).to_vec(),
            ..Default::default()
        };

        processor.consume(&transfer_item, 1).unwrap();
        let transferred = store
            .mobile_member_authority_projection("conversation-group")
            .unwrap()
            .unwrap();
        assert_eq!(transferred.authority_sequence, 3);
        assert_eq!(transferred.authority_hash, transfer_event.event_hash);
        assert_eq!(transferred.conversation.owner_ptid, "ptid:bob");
        assert_eq!(transferred.conversation.membership_epoch, 3);
        assert_eq!(transferred.conversation.mls_epoch, 1);
        assert_eq!(
            transferred
                .conversation
                .members
                .iter()
                .map(|member| (member.ptid.as_str(), member.role, member.muted))
                .collect::<Vec<_>>(),
            vec![
                ("ptid:alice", MemberRole::Admin as i32, false),
                ("ptid:bob", MemberRole::Owner as i32, false),
            ],
        );
    }

    fn conversation_command(command_id: &str, payload: chat_command::Payload) -> ChatCommand {
        ChatCommand {
            command_id: command_id.to_string(),
            conversation_id: "conversation-group".to_string(),
            sender: Some(messaging_core::proto::chat::CryptoEndpoint {
                ptid: "ptid:alice".to_string(),
                device_id: "alice-device".to_string(),
            }),
            observed_membership_epoch: 1,
            observed_mls_epoch: 1,
            client_timestamp: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            delivery_plan_sha256: vec![9; 32],
            authority_station_peer_id: "station-authority".to_string(),
            payload: Some(payload),
        }
    }

    fn activate_device(store: &MobileMessagingStore) -> FreshDeviceEnrollment {
        let identity = generate_fresh_device_identity("ptid:alice", [42; 32], 1).unwrap();
        DeviceEnrollmentRepository::install_fresh_device_identity(store, &identity).unwrap();
        let device_id = identity
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .device_id
            .as_str();
        DeviceEnrollmentRepository::complete_device_enrollment(store, device_id).unwrap();
        identity.enrollment
    }

    fn direct_session(receive_counter: u32) -> DirectSession {
        DirectSession {
            session_id: "session-1".into(),
            key: DirectSessionKey::new(
                "conversation-1",
                CryptoEndpoint {
                    ptid: "ptid:alice".into(),
                    device_id: "alice-device".into(),
                },
                CryptoEndpoint {
                    ptid: "ptid:bob".into(),
                    device_id: "bob-device".into(),
                },
                1,
            )
            .unwrap(),
            protocol_version: 1,
            established: true,
            peer_identity_key: [2; 32],
            ratchet: DrSessionState {
                session_id: "session-1".into(),
                root_key: [3; 32],
                self_priv: [4; 32],
                self_pub: [5; 32],
                peer_pub: Some([6; 32]),
                send_chain_key: Some([7; 32]),
                recv_chain_key: Some([8; 32]),
                n_send: 1,
                n_recv: receive_counter,
                n_prev: 0,
            },
            updated_at_unix_ms: 20,
        }
    }

    fn attachment_descriptor() -> EncryptedObjectDescriptor {
        EncryptedObjectDescriptor {
            object_id: "object-1".to_string(),
            storage_ref: "oss://messaging/object-1".to_string(),
            ciphertext_size: 33,
            ciphertext_sha256: vec![5; 32],
            media_type: "application/octet-stream".to_string(),
            chunk_size: secure_content_core::object::OBJECT_CHUNK_SIZE,
            chunk_count: 1,
            encryption_suite: AttachmentEncryptionSuite::Aes256GcmChunked as i32,
            tag_size: secure_content_core::object::OBJECT_TAG_SIZE,
            nonce_strategy: AttachmentNonceStrategy::Counter32Be as i32,
            chunk_ciphertext_sha256: vec![vec![6; 32]],
        }
    }

    fn attachment_metadata() -> AttachmentPlaintextMetadata {
        AttachmentPlaintextMetadata {
            attachment_id: "attachment-1".to_string(),
            filename: "proof.txt".to_string(),
            mime_type: "text/plain".to_string(),
            plaintext_size: 17,
            plaintext_sha256: vec![7; 32],
            object_key: vec![8; 32],
            base_nonce: vec![0; 12],
            object: Some(attachment_descriptor()),
            content_kind: AttachmentContentKind::File as i32,
            duration_ms: 0,
            voice_note: None,
        }
    }

    fn attachment_upload_transfer() -> AttachmentTransferRecord {
        AttachmentTransferRecord {
            attachment_id: "attachment-1".to_string(),
            conversation_id: "conversation-1".to_string(),
            message_id: "message-attachment".to_string(),
            authority_station_id: "station-authority".to_string(),
            direction: 1,
            state: AttachmentTransferState::Queued as i32,
            upload_id: String::new(),
            generation: 0,
            descriptor_sha256: vec![0; 32],
            completed_chunk_bitmap: vec![0],
            source_local_ref: "/tmp/mobile-attachment-source".to_string(),
            partial_local_ref: "/tmp/mobile-attachment-upload.part".to_string(),
            object_key: vec![8; 32],
            base_nonce: vec![0; 12],
            plaintext_size: 17,
            chunk_size: secure_content_core::object::OBJECT_CHUNK_SIZE,
            attempt_count: 0,
            next_attempt_at_unix_ms: 10,
            last_error_code: 0,
            updated_at_unix_ms: 10,
        }
    }

    fn seed_pending_public_message(store: &MobileMessagingStore) {
        let connection = store.connection.lock().unwrap();
        connection
            .execute(
                "INSERT INTO messaging_local_commands(
                    command_id, conversation_id, command_bytes, state, created_at_unix_ms
                 ) VALUES ('command-public', 'conversation-1', X'01', 'prepared', 10)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_outbox(
                    command_id, conversation_id, command_bytes, state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES (
                    'command-public', 'conversation-1', X'01', 'submitted', 0, 10, '', 10
                 )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_messages(
                    conversation_id, conversation_kind, message_id, sender_ptid,
                    sender_device_id, plaintext, reply_to_message_id,
                    thread_root_message_id, delivery_state, attempt_count,
                    next_attempt_at_unix_ms, last_error_code, created_at_unix_ms
                 ) VALUES (
                    'conversation-1', 1, 'message-public', 'ptid:alice',
                    'alice-device', 'hello', '', '', 'submitted', 0, 10, '', 10
                 )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_command_attempts(
                    command_id, conversation_id, message_id,
                    delivery_plan_sha256, state, created_at_unix_ms
                 ) VALUES (
                    'command-public', 'conversation-1', 'message-public',
                    zeroblob(32), 'submitted', 10
                 )",
                [],
            )
            .unwrap();
    }

    fn commit_public_message(store: &MobileMessagingStore) -> [u8; 32] {
        commit_public_message_with_consumed_at(store, 20)
    }

    fn commit_public_message_with_consumed_at(
        store: &MobileMessagingStore,
        consumed_at_unix_ms: i64,
    ) -> [u8; 32] {
        let hash = [13u8; 32];
        MessagingRepository::persist_claimed_item(
            store,
            "item-public",
            "event-public",
            "conversation-1",
            1,
            1,
            &hash,
            b"public-marker",
            10,
        )
        .unwrap();
        let commit = PublicEventReceiveCommit {
            item_id: "item-public",
            event_id: "event-public",
            conversation_id: "conversation-1",
            command_id: "command-public",
            message_id: "message-public",
            event_sequence: 1,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &hash,
            event_hash: &hash,
            previous_event_hash: &[],
            sender_ptid: "ptid:alice",
            sender_device_id: "alice-device",
            attachments: &[],
            reply_to_message_id: None,
            thread_root_message_id: None,
            committed_at_unix_ms: 20,
            receipt_id: "receipt-public",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms,
        };
        assert_eq!(
            store.commit_public_event(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_public_event(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        hash
    }

    #[test]
    fn accepted_command_result_commits_command_and_lane_atomically() {
        let store = store();
        seed_pending_public_message(&store);
        let payload_hash = [29u8; 32];
        CommandResultRepository::persist_claimed_item(
            &store,
            "item-command-result",
            "event-command-result",
            "conversation-1",
            1,
            2,
            &payload_hash,
            b"command-result",
            20,
        )
        .unwrap();
        let commit = CommandResultReceiveCommit {
            item_id: "item-command-result",
            event_id: "event-command-result",
            conversation_id: "conversation-1",
            command_id: "command-public",
            lane_sequence: 1,
            consumer_epoch: 2,
            payload_sha256: &payload_hash,
            disposition: CommandResultDisposition::Accepted,
            consumed_at_unix_ms: 21,
        };

        assert_eq!(
            CommandResultRepository::commit_command_result(&store, &commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            CommandResultRepository::commit_command_result(&store, &commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        let connection = store.connection.lock().unwrap();
        let states = connection
            .query_row(
                "SELECT local.state, outbox.state, attempt.state, pending.delivery_state
                 FROM messaging_local_commands local
                 JOIN messaging_command_outbox outbox USING(command_id)
                 JOIN messaging_command_attempts attempt USING(command_id)
                 JOIN messaging_messages pending
                   ON pending.conversation_id = attempt.conversation_id
                  AND pending.message_id = attempt.message_id
                 WHERE local.command_id = 'command-public'",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            states,
            (
                "committed".to_string(),
                "committed".to_string(),
                "committed".to_string(),
                "accepted".to_string(),
            )
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT lane_sequence, consumer_epoch
                     FROM messaging_lane_cursor WHERE id = 1",
                    [],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
                )
                .unwrap(),
            (1, 2)
        );
    }

    #[test]
    fn accepted_command_result_after_public_event_commits_the_next_lane() {
        let store = store();
        seed_pending_public_message(&store);
        let authority_hash = commit_public_message(&store);
        let payload_hash = [29u8; 32];
        CommandResultRepository::persist_claimed_item(
            &store,
            "item-late-command-result",
            "event-public",
            "conversation-1",
            2,
            2,
            &payload_hash,
            b"late-command-result",
            21,
        )
        .unwrap();
        let commit = CommandResultReceiveCommit {
            item_id: "item-late-command-result",
            event_id: "event-public",
            conversation_id: "conversation-1",
            command_id: "command-public",
            lane_sequence: 2,
            consumer_epoch: 2,
            payload_sha256: &payload_hash,
            disposition: CommandResultDisposition::Accepted,
            consumed_at_unix_ms: 22,
        };

        assert_eq!(
            CommandResultRepository::commit_command_result(&store, &commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            CommandResultRepository::commit_command_result(&store, &commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            MessagingRepository::lane_checkpoint(&store).unwrap(),
            (2, 2)
        );
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
            (1, authority_hash.to_vec())
        );
        let connection = store.connection.lock().unwrap();
        // ADR-3: commit promotes the same row instead of deleting it. The
        // promoted row carries the authority event and stays readable.
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_messages
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'
                       AND event_id = 'event-public'
                       AND event_sequence = 1",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT delivery_state FROM messaging_messages
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "accepted"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT plaintext FROM messaging_messages
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "hello"
        );
    }

    #[test]
    fn accepted_command_result_without_a_complete_owner_rolls_back_the_lane() {
        for incomplete_table in [
            None,
            Some("messaging_local_commands"),
            Some("messaging_command_outbox"),
            Some("messaging_command_attempts"),
        ] {
            let store = store();
            seed_pending_public_message(&store);
            let lane_sequence = if let Some(table) = incomplete_table {
                commit_public_message(&store);
                store
                    .connection
                    .lock()
                    .unwrap()
                    .execute(
                        &format!("UPDATE {table} SET state = 'submitted'"),
                        [],
                    )
                    .unwrap();
                2
            } else {
                store
                    .connection
                    .lock()
                    .unwrap()
                    .execute("DELETE FROM messaging_messages", [])
                    .unwrap();
                1
            };
            let payload_hash = [29u8; 32];
            CommandResultRepository::persist_claimed_item(
                &store,
                "item-incomplete-command-result",
                "event-public",
                "conversation-1",
                lane_sequence,
                2,
                &payload_hash,
                b"command-result",
                21,
            )
            .unwrap();
            let checkpoint = MessagingRepository::lane_checkpoint(&store).unwrap();
            let authority_head =
                MessagingRepository::authority_head(&store, "conversation-1").unwrap();
            let commit = CommandResultReceiveCommit {
                item_id: "item-incomplete-command-result",
                event_id: "event-public",
                conversation_id: "conversation-1",
                command_id: "command-public",
                lane_sequence,
                consumer_epoch: 2,
                payload_sha256: &payload_hash,
                disposition: CommandResultDisposition::Accepted,
                consumed_at_unix_ms: 22,
            };

            assert_eq!(
                CommandResultRepository::commit_command_result(&store, &commit)
                    .unwrap_err(),
                "mobile messaging accepted command result was not fenced",
                "incomplete owner: {incomplete_table:?}"
            );
            assert_eq!(
                MessagingRepository::lane_checkpoint(&store).unwrap(),
                checkpoint
            );
            assert_eq!(
                MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
                authority_head
            );
            assert!(!CommandResultRepository::consumption_marker_matches(
                &store,
                commit.item_id,
                &payload_hash,
            )
            .unwrap());
        }
    }

    #[test]
    fn accepted_member_authority_reconciliation_settles_intent_before_event() {
        let store = store();
        let previous_hash = seed_group_conversation(&store);
        let command = ConversationMemberAuthorityCommand {
            version: 1,
            command_id: "member-authority-reconciliation".to_string(),
            conversation_id: "conversation-group".to_string(),
            operator: Some(ProtoCryptoEndpoint {
                ptid: "ptid:alice".to_string(),
                device_id: "alice-device".to_string(),
            }),
            target_ptid: "ptid:bob".to_string(),
            action: ConversationMemberAuthorityAction::UpdateMember as i32,
            authority_station_peer_id: "station-authority".to_string(),
            authority_sequence: 1,
            authority_hash: previous_hash.to_vec(),
            observed_membership_epoch: 1,
            observed_mls_epoch: 1,
            client_timestamp: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            ..Default::default()
        };
        store.persist_member_authority_command(&command).unwrap();
        let next = MessagingRepository::next_command(&store, 1_000)
            .unwrap()
            .expect("member-authority command");
        MessagingRepository::mark_command_submitted(
            &store,
            &command.command_id,
            &next.command_bytes,
            next.attempt_count,
        )
        .unwrap();
        let submitted = MessagingRepository::submitted_commands(&store)
            .unwrap()
            .remove(0);

        MessagingRepository::apply_command_reconciliations(
            &store,
            &[CommandReconciliation {
                command_id: submitted.command_id,
                conversation_id: submitted.conversation_id,
                command_bytes: submitted.command_bytes,
                command_sha256: submitted.command_sha256,
                disposition: CommandReconciliationDisposition::Accepted,
            }],
            2_000,
        )
        .unwrap();

        let connection = store.connection.lock().unwrap();
        let states = connection
            .query_row(
                "SELECT local.state, outbox.state, attempt.state, intent.state
                 FROM messaging_local_commands local
                 JOIN messaging_command_outbox outbox USING(command_id)
                 JOIN messaging_command_attempts attempt USING(command_id)
                 JOIN messaging_member_authority_intents intent USING(command_id)
                 WHERE local.command_id = ?1",
                params![command.command_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            states,
            (
                "committed".to_string(),
                "committed".to_string(),
                "committed".to_string(),
                "committed".to_string(),
            )
        );
        drop(connection);
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-group").unwrap(),
            (1, previous_hash.to_vec()),
        );
        assert_eq!(
            MessagingRepository::lane_checkpoint(&store).unwrap(),
            (1, 1)
        );
    }

    #[test]
    fn conversation_commit_is_atomic_and_replay_safe() {
        let store = store();
        let hash = [7u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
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
        let projection = ConversationProjection {
            conversation_id: "conversation-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: 2,
            name: "Group".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![
                authority_member("ptid:alice", MemberRole::Owner as i32),
                authority_member("ptid:bob", MemberRole::Member as i32),
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 10,
        };
        let commit = ConversationStateReceiveCommit {
            item_id: "item-1",
            event_id: "event-1",
            conversation_id: "conversation-1",
            event_sequence: 1,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &hash,
            event_hash: &hash,
            previous_event_hash: &[],
            projection: &projection,
            receipt_id: "receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 11,
        };
        assert_eq!(
            store.commit_conversation_state(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store.commit_conversation_state(&commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert!(MessagingRepository::consumption_marker_matches(&store, "item-1", &hash).unwrap());
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
        assert_eq!(
            store.conversation_projections().unwrap()[0].federation_id,
            "federation-1"
        );
        assert_eq!(
            store.conversation_projections().unwrap()[0]
                .members
                .iter()
                .map(|member| member.ptid.as_str())
                .collect::<Vec<_>>(),
            vec!["ptid:alice", "ptid:bob"],
        );
    }

    #[test]
    fn failed_binding_rolls_back_projection_and_cursor() {
        let store = store();
        let hash = [9u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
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
        let projection = ConversationProjection {
            conversation_id: "conversation-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: 1,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 10,
        };
        let commit = ConversationStateReceiveCommit {
            item_id: "item-1",
            event_id: "wrong-event",
            conversation_id: "conversation-1",
            event_sequence: 1,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &hash,
            event_hash: &hash,
            previous_event_hash: &[],
            projection: &projection,
            receipt_id: "receipt-1",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 11,
        };
        assert!(store.commit_conversation_state(&commit).is_err());
        assert!(store.conversation_projections().unwrap().is_empty());
        assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
    }

    #[test]
    fn command_transition_is_exact_byte_and_attempt_bound() {
        let store = store();
        store.insert_command("command-1", b"command", 10);
        let next = store.next_command(10).unwrap().unwrap();
        assert_eq!(next.command_id, "command-1");
        assert!(store
            .mark_command_retry("command-1", b"wrong", 0, 20, "timeout")
            .is_err());
        store
            .mark_command_retry("command-1", b"command", 0, 20, "timeout")
            .unwrap();
        assert!(store.next_command(19).unwrap().is_none());
        assert_eq!(store.next_command(20).unwrap().unwrap().attempt_count, 1);
        assert_eq!(store.next_scheduled_work_at().unwrap(), Some(20));
        {
            let connection = store.connection.lock().unwrap();
            let states = connection
                .query_row(
                    "SELECT local.state, outbox.state, attempt.state, pending.delivery_state,
                            outbox.attempt_count, pending.attempt_count
                     FROM messaging_local_commands local
                     JOIN messaging_command_outbox outbox USING(command_id)
                     JOIN messaging_command_attempts attempt USING(command_id)
                     JOIN messaging_messages pending
                       ON pending.conversation_id = attempt.conversation_id
                      AND pending.message_id = attempt.message_id
                     WHERE local.command_id = 'command-1'",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, i64>(4)?,
                            row.get::<_, i64>(5)?,
                        ))
                    },
                )
                .unwrap();
            assert_eq!(
                states,
                (
                    "prepared".to_string(),
                    "retry_wait".to_string(),
                    "retry_wait".to_string(),
                    "retry_wait".to_string(),
                    1,
                    1,
                )
            );
        }
        store
            .mark_command_submitted("command-1", b"command", 1)
            .unwrap();
        let connection = store.connection.lock().unwrap();
        let states = connection
            .query_row(
                "SELECT local.state, outbox.state, attempt.state, pending.delivery_state
                 FROM messaging_local_commands local
                 JOIN messaging_command_outbox outbox USING(command_id)
                 JOIN messaging_command_attempts attempt USING(command_id)
                 JOIN messaging_messages pending
                   ON pending.conversation_id = attempt.conversation_id
                  AND pending.message_id = attempt.message_id
                 WHERE local.command_id = 'command-1'",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            states,
            (
                "submitted".to_string(),
                "submitted".to_string(),
                "submitted".to_string(),
                "submitted".to_string(),
            )
        );
        drop(connection);
        assert_eq!(store.next_scheduled_work_at().unwrap(), None);
    }

    #[test]
    fn superseded_send_reuses_logical_message_with_fresh_attempt() {
        let store = store();
        store.insert_command("command-old", b"command-old", 10);
        store
            .mark_command_superseded("command-old", b"command-old", 0)
            .unwrap();
        let private_content =
            messaging_core::codec::private_content::encode_message_private_content("hello", &[])
                .unwrap();
        store
            .with_transaction(|transaction| {
                persist_pending_sender(
                    transaction,
                    b"command-new",
                    &PendingSenderProjection {
                        command_id: "command-new",
                        conversation_id: "conversation-1",
                        conversation_kind: 1,
                        message_id: "message-1",
                        sender_ptid: "ptid:alice",
                        sender_device_id: "alice-device",
                        plaintext: "hello",
                        reply_to_message_id: "",
                        thread_root_message_id: "",
                        attachments: &[],
                        private_content: &private_content,
                        delivery_plan_sha256: &[8; 32],
                        created_at_unix_ms: 20,
                        required_device_count: 0,
                    },
                )
            })
            .unwrap();

        let connection = store.connection.lock().unwrap();
        assert_eq!(
            connection
                .query_row(
                    "SELECT delivery_state FROM messaging_messages
                     WHERE conversation_id = 'conversation-1' AND message_id = 'message-1'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "pending"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_command_attempts
                     WHERE conversation_id = 'conversation-1' AND message_id = 'message-1'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            2
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT state FROM messaging_command_attempts
                     WHERE command_id = 'command-old'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "superseded"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT state FROM messaging_command_attempts
                     WHERE command_id = 'command-new'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "prepared"
        );
    }

    #[test]
    fn reprepare_never_demotes_authority_promoted_message() {
        // MPU review M1: re-preparing a message the authority already promoted
        // must keep its authoritative state/event/error instead of resetting it
        // to the local 'pending' admission state.
        let store = store();
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, conversation_kind, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        reply_to_message_id, thread_root_message_id,
                        delivery_state, event_sequence, committed_at_unix_ms,
                        created_at_unix_ms, last_error_code
                     ) VALUES (
                        'conversation-1', 1, 'message-1',
                        'ptid:alice', 'alice-device', 'hello', '', '',
                        'delivered', 7, 20, 20, 'stale_code'
                     )",
                    [],
                )
                .unwrap();
        }
        let private_content =
            messaging_core::codec::private_content::encode_message_private_content("hello", &[])
                .unwrap();
        store
            .with_transaction(|transaction| {
                persist_pending_sender(
                    transaction,
                    b"command-reprepare",
                    &PendingSenderProjection {
                        command_id: "command-reprepare",
                        conversation_id: "conversation-1",
                        conversation_kind: 1,
                        message_id: "message-1",
                        sender_ptid: "ptid:alice",
                        sender_device_id: "alice-device",
                        plaintext: "hello",
                        reply_to_message_id: "",
                        thread_root_message_id: "",
                        attachments: &[],
                        private_content: &private_content,
                        delivery_plan_sha256: &[8; 32],
                        created_at_unix_ms: 20,
                        required_device_count: 0,
                    },
                )
            })
            .unwrap();

        let connection = store.connection.lock().unwrap();
        let (state, sequence, error_code) = connection
            .query_row(
                "SELECT delivery_state, event_sequence, last_error_code
                 FROM messaging_messages
                 WHERE conversation_id = 'conversation-1' AND message_id = 'message-1'",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<i64>>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(state, "delivered");
        assert_eq!(sequence, Some(7));
        assert_eq!(error_code, "stale_code");
    }

    #[test]
    fn superseded_interaction_is_recovered_once_by_a_durable_replacement() {
        let store = store();
        store
            .with_transaction(|transaction| {
                persist_local_command(
                    transaction,
                    "interaction-old",
                    "conversation-1",
                    b"interaction-old",
                    10,
                )?;
                transaction
                    .execute(
                        "INSERT INTO messaging_command_attempts(
                            command_id, conversation_id, message_id,
                            delivery_plan_sha256, state, created_at_unix_ms
                         ) VALUES (
                            'interaction-old', 'conversation-1', 'message-1',
                            ?1, 'prepared', 10
                         )",
                        params![vec![7u8; 32]],
                    )
                    .map_err(|error| error.to_string())?;
                transaction
                    .execute(
                        "INSERT INTO messaging_interaction_intents(
                            command_id, intent_id, replaces_command_id,
                            conversation_id, target_message_id,
                            interaction_kind, edited_text, state, created_at_unix_ms
                         ) VALUES (
                            'interaction-old', 'interaction-old', '',
                            'conversation-1', 'message-1',
                            'retract', NULL, 'prepared', 10
                         )",
                        [],
                    )
                    .map_err(|error| error.to_string())?;
                Ok(())
            })
            .unwrap();
        store
            .mark_command_superseded("interaction-old", b"interaction-old", 0)
            .unwrap();
        assert_eq!(
            store
                .next_superseded_interaction()
                .unwrap()
                .unwrap()
                .command_id,
            "interaction-old"
        );
        assert_eq!(store.next_scheduled_work_at().unwrap(), Some(0));

        store
            .with_transaction(|transaction| {
                persist_interaction_command(
                    transaction,
                    "interaction-old",
                    Some("interaction-old"),
                    "interaction-new",
                    "conversation-1",
                    "message-1",
                    "retract",
                    None,
                    b"interaction-new",
                    &[8; 32],
                    20,
                )
            })
            .unwrap();
        assert!(store.next_superseded_interaction().unwrap().is_none());
        let connection = store.connection.lock().unwrap();
        assert_eq!(
            connection
                .query_row(
                    "SELECT state FROM messaging_interaction_intents
                     WHERE command_id = 'interaction-old'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "replaced"
        );
    }

    #[test]
    fn pending_membership_intent_round_trips_before_plan_preparation() {
        let store = store();
        let intent = PendingMembershipIntent {
            intent_id: "intent-1".to_string(),
            conversation_id: "conversation-1".to_string(),
            action: 1,
            target_ptid: "ptid:bob".to_string(),
            target_device_id: String::new(),
            role: "member".to_string(),
            created_at_unix_ms: 10,
        };

        store.create_membership_intent(&intent).unwrap();

        assert_eq!(store.pending_membership_intents().unwrap(), vec![intent]);
    }

    #[test]
    fn conversation_update_and_dissolve_use_one_outbox_and_ordered_readback() {
        let store = store();
        let genesis_hash = seed_group_conversation(&store);
        let update = conversation_command(
            "update-command",
            chat_command::Payload::UpdateConversation(
                messaging_core::proto::chat::UpdateConversationIntent {
                    name: Some("Renamed".to_string()),
                    description: Some("Updated description".to_string()),
                    ..Default::default()
                },
            ),
        );
        store
            .persist_conversation_command(&ConversationCommandCommit {
                command: &update,
                expected_authority_sequence: 1,
                expected_authority_hash: &genesis_hash,
                created_at_unix_ms: 20,
            })
            .unwrap();
        store
            .mark_command_retry(
                "update-command",
                &update.encode_to_vec(),
                0,
                21,
                "transport",
            )
            .unwrap();
        let retry = store.next_command(21).unwrap().unwrap();
        assert_eq!(retry.command_id, "update-command");
        assert_eq!(retry.command_bytes, update.encode_to_vec());
        assert_eq!(retry.attempt_count, 1);
        store
            .mark_command_submitted("update-command", &update.encode_to_vec(), 1)
            .unwrap();

        let update_payload_hash = [5u8; 32];
        let update_event_hash = [6u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "update-item",
            "update-event",
            "conversation-group",
            2,
            1,
            &update_payload_hash,
            b"update-delivery",
            21,
        )
        .unwrap();
        store
            .commit_conversation_mutation_event(&ConversationMutationReceiveCommit {
                item_id: "update-item",
                event_id: "update-event",
                conversation_id: "conversation-group",
                command_id: "update-command",
                event_sequence: 2,
                lane_sequence: 2,
                consumer_epoch: 1,
                payload_sha256: &update_payload_hash,
                event_hash: &update_event_hash,
                previous_event_hash: &genesis_hash,
                membership_epoch: 1,
                mls_epoch: 1,
                mutation: ConversationMutation::Update {
                    name: Some("Renamed"),
                    description: Some("Updated description"),
                    avatar_object_id: None,
                },
                receipt_id: "update-receipt",
                receipt_bytes: b"update-receipt",
                consumed_at_unix_ms: 22,
            })
            .unwrap();
        let projection = store.mobile_conversation_projections().unwrap().remove(0);
        assert_eq!(projection.name, "Renamed");
        assert_eq!(projection.description, "Updated description");
        assert!(projection.active);
        assert_eq!(
            store
                .command_status("update-command")
                .unwrap()
                .unwrap()
                .state,
            "committed"
        );

        let dissolve = conversation_command(
            "dissolve-command",
            chat_command::Payload::DissolveConversation(
                messaging_core::proto::chat::DissolveConversationIntent {},
            ),
        );
        store
            .persist_conversation_command(&ConversationCommandCommit {
                command: &dissolve,
                expected_authority_sequence: 2,
                expected_authority_hash: &update_event_hash,
                created_at_unix_ms: 30,
            })
            .unwrap();
        let dissolve_payload_hash = [7u8; 32];
        let dissolve_event_hash = [8u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "dissolve-item",
            "dissolve-event",
            "conversation-group",
            3,
            1,
            &dissolve_payload_hash,
            b"dissolve-delivery",
            31,
        )
        .unwrap();
        store
            .commit_conversation_mutation_event(&ConversationMutationReceiveCommit {
                item_id: "dissolve-item",
                event_id: "dissolve-event",
                conversation_id: "conversation-group",
                command_id: "dissolve-command",
                event_sequence: 3,
                lane_sequence: 3,
                consumer_epoch: 1,
                payload_sha256: &dissolve_payload_hash,
                event_hash: &dissolve_event_hash,
                previous_event_hash: &update_event_hash,
                membership_epoch: 1,
                mls_epoch: 1,
                mutation: ConversationMutation::Dissolve,
                receipt_id: "dissolve-receipt",
                receipt_bytes: b"dissolve-receipt",
                consumed_at_unix_ms: 32,
            })
            .unwrap();
        let projection = store.mobile_conversation_projections().unwrap().remove(0);
        assert!(!projection.active);
        assert_eq!(
            store
                .command_status("dissolve-command")
                .unwrap()
                .unwrap()
                .state,
            "committed"
        );
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-group").unwrap(),
            (3, dissolve_event_hash.to_vec())
        );
    }

    #[test]
    fn terminal_membership_failure_cleans_durable_pending_transition() {
        let store = store();
        store.insert_command("membership-command", b"membership", 10);
        let connection = store.connection.lock().unwrap();
        connection
            .execute(
                "DELETE FROM messaging_messages
                 WHERE conversation_id = 'conversation-1' AND message_id = 'message-1'",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_membership_intents(
                    intent_id, conversation_id, action, target_ptid,
                    target_device_id, role, state, command_id, created_at_unix_ms
                 ) VALUES (
                    'intent-1', 'conversation-1', 1, 'ptid:bob',
                    'bob-device', 'member', 'prepared', 'membership-command', 10
                 )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO messaging_mls_pending_transitions(
                    conversation_id, transition_id, command_id, transition_state
                 ) VALUES ('conversation-1', 'transition-1', 'membership-command', ?1)",
                params![b"state".as_slice()],
            )
            .unwrap();
        drop(connection);

        store
            .mark_command_failed("membership-command", b"membership", 0, "authority_rejected")
            .unwrap();

        let connection = store.connection.lock().unwrap();
        for table in [
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_command_attempts",
            "messaging_membership_intents",
        ] {
            let state = connection
                .query_row(
                    &format!(
                        "SELECT state FROM {table}
                         WHERE command_id = 'membership-command'"
                    ),
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap();
            assert_eq!(state, "failed", "table {table}");
        }
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_mls_pending_transitions
                     WHERE command_id = 'membership-command'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn claimed_item_replay_refreshes_only_to_a_newer_consumer_epoch() {
        let store = store();
        MessagingRepository::persist_claimed_item(
            &store,
            "item-reclaimed",
            "event-1",
            "conversation-1",
            1,
            2,
            &[1; 32],
            b"payload",
            10,
        )
        .unwrap();
        MessagingRepository::persist_claimed_item(
            &store,
            "item-reclaimed",
            "event-1",
            "conversation-1",
            1,
            3,
            &[1; 32],
            b"payload",
            20,
        )
        .unwrap();
        assert!(MessagingRepository::persist_claimed_item(
            &store,
            "item-reclaimed",
            "event-1",
            "conversation-1",
            1,
            2,
            &[1; 32],
            b"payload",
            30,
        )
        .is_err());
        assert_eq!(
            store
                .connection
                .lock()
                .unwrap()
                .query_row(
                    "SELECT consumer_epoch, claimed_at_unix_ms
                     FROM messaging_inbox_items WHERE item_id = 'item-reclaimed'",
                    [],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
                )
                .unwrap(),
            (3, 20)
        );
    }

    #[test]
    fn claimed_item_replay_rejects_different_payload() {
        let store = store();
        MessagingRepository::persist_claimed_item(
            &store,
            "item-1",
            "event-1",
            "conversation-1",
            1,
            1,
            &[1; 32],
            b"payload",
            10,
        )
        .unwrap();
        assert!(MessagingRepository::persist_claimed_item(
            &store,
            "item-1",
            "event-1",
            "conversation-1",
            1,
            1,
            &[2; 32],
            b"different",
            10,
        )
        .is_err());
    }

    #[test]
    fn non_contiguous_authority_event_rolls_back_receive_state() {
        let store = store();
        let hash = [4u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-2",
            "event-2",
            "conversation-1",
            1,
            1,
            &hash,
            b"payload",
            10,
        )
        .unwrap();
        let projection = ConversationProjection {
            conversation_id: "conversation-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: 1,
            name: String::new(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![authority_member("ptid:alice", MemberRole::Owner as i32)],
            membership_epoch: 1,
            mls_epoch: 0,
            active: true,
            updated_at_unix_ms: 10,
        };
        let commit = ConversationStateReceiveCommit {
            item_id: "item-2",
            event_id: "event-2",
            conversation_id: "conversation-1",
            event_sequence: 2,
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &hash,
            event_hash: &hash,
            previous_event_hash: &[3; 32],
            projection: &projection,
            receipt_id: "receipt-2",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 11,
        };
        assert!(store.commit_conversation_state(&commit).is_err());
        assert!(!MessagingRepository::consumption_marker_matches(&store, "item-2", &hash).unwrap());
        assert!(store.conversation_projections().unwrap().is_empty());
        assert_eq!(store.lane_checkpoint().unwrap(), (0, 0));
    }

    #[test]
    fn direct_receive_atomically_persists_ratchet_projection_and_skipped_key() {
        let store = store();
        let hash = [9u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-direct",
            "event-direct",
            "conversation-1",
            1,
            1,
            &hash,
            b"ciphertext",
            10,
        )
        .unwrap();
        let session = direct_session(1);
        let skipped = DrSkippedMessageKey {
            session_id: session.session_id.clone(),
            peer_pub: [6; 32],
            counter: 0,
            message_key: [10; 32],
        };
        let projection = DirectMessageContent {
            conversation_id: "conversation-1".into(),
            event_id: "event-direct".into(),
            event_sequence: 1,
            message_id: "message-1".into(),
            sender_ptid: "ptid:bob".into(),
            sender_device_id: "bob-device".into(),
            plaintext: "hello".into(),
            attachments: vec![],
            committed_at_unix_ms: 20,
            reply_to_message_id: None,
            thread_root_message_id: None,
            mentions: MessageMentions::empty(),
        };
        let commit = DirectReceiveCommit {
            item_id: "item-direct",
            event_id: "event-direct",
            conversation_id: "conversation-1",
            lane_sequence: 1,
            consumer_epoch: 1,
            payload_sha256: &hash,
            event_hash: &hash,
            previous_event_hash: &[],
            session: &session,
            new_skipped: &[skipped],
            consumed_skipped: None,
            consumed_one_time_prekey_id: None,
            projection: &projection,
            receipt_id: "consume-receipt",
            receipt_bytes: b"consume",
            delivery_receipt_id: "delivery-receipt",
            delivery_receipt_bytes: b"delivery",
            consumed_at_unix_ms: 20,
        };
        assert_eq!(
            store.commit_direct_receive(&commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store
                .load_direct_session("session-1")
                .unwrap()
                .unwrap()
                .ratchet
                .n_recv,
            1
        );
        assert_eq!(
            store.load_direct_skipped_keys("session-1").unwrap().len(),
            1
        );
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
            (1, hash.to_vec())
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (1, 1));
    }

    #[test]
    fn public_event_commits_pending_sender_and_exact_command_atomically() {
        let store = store();
        seed_pending_public_message(&store);

        let hash = commit_public_message(&store);
        let connection = store.connection.lock().unwrap();
        let projection = connection
            .query_row(
                "SELECT plaintext, delivery_state FROM messaging_messages
                 WHERE conversation_id = 'conversation-1' AND message_id = 'message-public'",
                [],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .unwrap();
        assert_eq!(projection, ("hello".to_string(), "accepted".to_string()));
        assert_eq!(
            connection
                .query_row(
                    "SELECT state FROM messaging_command_outbox
                     WHERE command_id = 'command-public'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "committed"
        );
        drop(connection);
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
            (1, hash.to_vec())
        );
    }

    #[test]
    fn interaction_commit_updates_projection_and_rolls_back_unknown_target() {
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        let reaction_hash = [14u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-reaction",
            "event-reaction",
            "conversation-1",
            2,
            1,
            &reaction_hash,
            b"reaction",
            21,
        )
        .unwrap();
        let reaction = InteractionReceiveCommit {
            item_id: "item-reaction",
            event_id: "event-reaction",
            command_id: "remote-command",
            conversation_id: "conversation-1",
            event_sequence: 2,
            lane_sequence: 2,
            consumer_epoch: 1,
            payload_sha256: &reaction_hash,
            event_hash: &reaction_hash,
            previous_event_hash: &first_hash,
            message_id: "message-public",
            mutation: InteractionMutation::Reaction {
                actor_ptid: "ptid:bob",
                reaction: "thumbs-up",
                removed: false,
                created_at_unix_ms: 22,
            },
            mls_session_state: None,
            membership_epoch: 1,
            mls_epoch: 0,
            receipt_id: "receipt-reaction",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 22,
        };
        assert_eq!(
            MessagingRepository::commit_interaction_event(&store, &reaction).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            store
                .connection
                .lock()
                .unwrap()
                .query_row(
                    "SELECT reaction FROM message_reactions
                     WHERE message_id = 'message-public' AND actor_ptid = 'ptid:bob'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "thumbs-up"
        );

        let missing_hash = [15u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-missing",
            "event-missing",
            "conversation-1",
            3,
            1,
            &missing_hash,
            b"missing",
            23,
        )
        .unwrap();
        let missing = InteractionReceiveCommit {
            item_id: "item-missing",
            event_id: "event-missing",
            command_id: "remote-command-2",
            conversation_id: "conversation-1",
            event_sequence: 3,
            lane_sequence: 3,
            consumer_epoch: 1,
            payload_sha256: &missing_hash,
            event_hash: &missing_hash,
            previous_event_hash: &reaction_hash,
            message_id: "missing-message",
            mutation: InteractionMutation::Reaction {
                actor_ptid: "ptid:bob",
                reaction: "thumbs-up",
                removed: false,
                created_at_unix_ms: 23,
            },
            mls_session_state: None,
            membership_epoch: 1,
            mls_epoch: 0,
            receipt_id: "receipt-missing",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 23,
        };
        assert!(MessagingRepository::commit_interaction_event(&store, &missing).is_err());
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 1));
        assert!(!MessagingRepository::consumption_marker_matches(
            &store,
            "item-missing",
            &missing_hash
        )
        .unwrap());
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
            (2, reaction_hash.to_vec())
        );
        let projection = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        assert_eq!(projection.len(), 1);
        assert_eq!(
            projection[0].reactions,
            vec![("ptid:bob".to_string(), "thumbs-up".to_string(), 22)]
        );
        assert_eq!(
            store
                .search_message_projections("conversation-1", "hello", None, 10)
                .unwrap()[0]
                .message_id,
            "message-public"
        );
    }

    #[test]
    fn observe_only_interaction_advances_head_without_mutating_projection() {
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        let observed_hash = [20u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-observed",
            "event-observed",
            "conversation-1",
            2,
            1,
            &observed_hash,
            b"observed",
            21,
        )
        .unwrap();

        assert_eq!(
            MessagingRepository::commit_interaction_event(
                &store,
                &InteractionReceiveCommit {
                    item_id: "item-observed",
                    event_id: "event-observed",
                    command_id: "observed-command",
                    conversation_id: "conversation-1",
                    event_sequence: 2,
                    lane_sequence: 2,
                    consumer_epoch: 1,
                    payload_sha256: &observed_hash,
                    event_hash: &observed_hash,
                    previous_event_hash: &first_hash,
                    message_id: "message-already-retained",
                    mutation: InteractionMutation::ObserveOnly,
                    mls_session_state: None,
                    membership_epoch: 1,
                    mls_epoch: 0,
                    receipt_id: "receipt-observed",
                    receipt_bytes: b"receipt",
                    consumed_at_unix_ms: 21,
                },
            )
            .unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            MessagingRepository::authority_head(&store, "conversation-1").unwrap(),
            (2, observed_hash.to_vec())
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 1));
        assert_eq!(
            store
                .conversation_message_projections("conversation-1")
                .unwrap()[0]
                .plaintext,
            "hello"
        );
    }

    #[test]
    fn moderation_and_actor_hide_keep_distinct_projection_readback() {
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        let moderation_hash = [21u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-moderation",
            "event-moderation",
            "conversation-1",
            2,
            1,
            &moderation_hash,
            b"moderation",
            21,
        )
        .unwrap();
        MessagingRepository::commit_interaction_event(
            &store,
            &InteractionReceiveCommit {
                item_id: "item-moderation",
                event_id: "event-moderation",
                command_id: "moderation-command",
                conversation_id: "conversation-1",
                event_sequence: 2,
                lane_sequence: 2,
                consumer_epoch: 1,
                payload_sha256: &moderation_hash,
                event_hash: &moderation_hash,
                previous_event_hash: &first_hash,
                message_id: "message-public",
                mutation: InteractionMutation::Moderate {
                    moderator_ptid: "ptid:owner",
                    reason_code: "group_policy_violation",
                    moderated_at_unix_ms: 21,
                },
                mls_session_state: None,
                membership_epoch: 1,
                mls_epoch: 0,
                receipt_id: "receipt-moderation",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 21,
            },
        )
        .unwrap();

        let moderated = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        assert_eq!(moderated.len(), 1);
        assert!(!moderated[0].retracted);
        assert!(moderated[0].moderated);
        assert_eq!(
            moderated[0].moderation_reason_code.as_deref(),
            Some("group_policy_violation")
        );
        assert!(moderated[0].plaintext.is_empty());

        let hide_hash = [22u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-hide",
            "event-hide",
            "conversation-1",
            3,
            1,
            &hide_hash,
            b"hide",
            22,
        )
        .unwrap();
        MessagingRepository::commit_interaction_event(
            &store,
            &InteractionReceiveCommit {
                item_id: "item-hide",
                event_id: "event-hide",
                command_id: "hide-command",
                conversation_id: "conversation-1",
                event_sequence: 3,
                lane_sequence: 3,
                consumer_epoch: 1,
                payload_sha256: &hide_hash,
                event_hash: &hide_hash,
                previous_event_hash: &moderation_hash,
                message_id: "message-public",
                mutation: InteractionMutation::HideForActor,
                mls_session_state: None,
                membership_epoch: 1,
                mls_epoch: 0,
                receipt_id: "receipt-hide",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 22,
            },
        )
        .unwrap();

        assert!(store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .is_empty());
        let connection = store.connection.lock().unwrap();
        assert_eq!(
            connection
                .query_row(
                    "SELECT plaintext, hidden_for_actor
                     FROM messaging_messages
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)),
                )
                .unwrap(),
            (String::new(), true)
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT kind, authority_sequence, authority_event_hash
                     FROM message_redaction_tombstones
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, Vec<u8>>(2)?,
                        ))
                    },
                )
                .unwrap(),
            ("hidden_for_actor".to_string(), 3, hide_hash.to_vec())
        );
    }

    fn pin_projection_fixture() -> (MobileMessagingStore, Vec<ConversationMessageProjection>) {
        let store = store();
        seed_pending_public_message(&store);
        let connection = store.connection.lock().unwrap();
        let mut expected = Vec::new();
        for (message_id, sequence, timestamp, thread_root, pin) in [
            ("a-root", 2, 20, None, Some(("ptid:bob", 200))),
            ("b-reply", 1, 20, Some("a-root"), Some(("ptid:alice", 100))),
            ("c-unpinned", 3, 30, None, None),
            ("d-wrong-conversation", 4, 40, None, None),
            (
                "e-retracted",
                5,
                50,
                Some("a-root"),
                Some(("ptid:carol", 300)),
            ),
        ] {
            let retracted = message_id == "e-retracted";
            let event_id = format!("event-{message_id}");
            connection
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms,
                        reply_to_message_id, thread_root_message_id,
                        edited_text, edited_at_unix_ms, retracted
                     ) VALUES (
                        'conversation-1', ?1, ?2, ?3, 'ptid:alice', 'alice-device',
                        'hello', 'accepted', ?4, ?4, COALESCE(?5, ''), COALESCE(?5, ''),
                        'hello edited', 60, ?6
                     )",
                    params![
                        event_id,
                        sequence,
                        message_id,
                        timestamp,
                        thread_root,
                        retracted
                    ],
                )
                .unwrap();
            index_message_search(
                &connection,
                "conversation-1",
                message_id,
                "hello edited",
                &[],
            )
            .unwrap();
            if let Some((actor, pinned_at)) = pin {
                connection
                    .execute(
                        "INSERT INTO message_pins VALUES ('conversation-1', ?1, ?2, ?3)",
                        params![message_id, actor, pinned_at],
                    )
                    .unwrap();
            }
            expected.push(ConversationMessageProjection {
                event_id: Some(event_id),
                event_sequence: Some(sequence),
                message_id: message_id.to_string(),
                sender_ptid: "ptid:alice".to_string(),
                sender_device_id: "alice-device".to_string(),
                plaintext: if retracted {
                    String::new()
                } else {
                    "hello".to_string()
                },
                attachments: Vec::new(),
                state: "accepted".to_string(),
                timestamp_unix_ms: timestamp,
                reply_to_message_id: thread_root.map(str::to_string),
                thread_root_message_id: thread_root.map(str::to_string),
                edited_text: (!retracted).then(|| "hello edited".to_string()),
                edited_at_unix_ms: (!retracted).then_some(60),
                retracted,
                moderated: false,
                moderation_reason_code: None,
                reactions: Vec::new(),
                pinned_by_ptid: pin.map(|(actor, _)| actor.to_string()),
                pinned_at_unix_ms: pin.map(|(_, timestamp)| timestamp),
                read_by_ptids: Vec::new(),
                attempt_count: 0,
                next_attempt_at_unix_ms: None,
                last_error_code: None,
                required_device_count: 0,
                delivered_device_count: 0,
                mentions_json: String::new(),
            });
        }
        connection
            .execute_batch(
                "UPDATE messaging_messages
                 SET reply_to_message_id = 'a-root', thread_root_message_id = 'a-root',
                     delivery_state = 'retry_wait'
                 WHERE message_id = 'message-public';
                 INSERT INTO message_pins VALUES
                    ('conversation-1', 'message-public', 'ptid:dave', 400),
                    ('conversation-2', 'a-root', 'ptid:other', 999),
                    ('conversation-2', 'd-wrong-conversation', 'ptid:other', 999);
                 INSERT INTO message_reactions VALUES
                    ('a-root', 'ptid:bob', 'thumbs-up', 70);
                 INSERT INTO read_cursors VALUES
                    ('conversation-1', 'ptid:bob', 2, 80),
                    ('conversation-1', 'ptid:alice', 5, 80),
                    ('conversation-2', 'ptid:other', 5, 80);",
            )
            .unwrap();
        let attachment = attachment_metadata();
        for message_id in ["a-root", "e-retracted"] {
            persist_received_message_attachments(
                &connection,
                message_id,
                std::slice::from_ref(&attachment),
            )
            .unwrap();
        }
        expected[0].attachments = vec![attachment];
        expected[0].reactions = vec![("ptid:bob".to_string(), "thumbs-up".to_string(), 70)];
        expected[0].read_by_ptids = vec!["ptid:bob".to_string()];
        expected[1].read_by_ptids = vec!["ptid:bob".to_string()];
        expected.push(ConversationMessageProjection {
            event_id: None,
            event_sequence: None,
            message_id: "message-public".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            plaintext: "hello".to_string(),
            attachments: Vec::new(),
            state: "retry_wait".to_string(),
            timestamp_unix_ms: 10,
            reply_to_message_id: Some("a-root".to_string()),
            thread_root_message_id: Some("a-root".to_string()),
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: false,
            moderated: false,
            moderation_reason_code: None,
            reactions: Vec::new(),
            pinned_by_ptid: Some("ptid:dave".to_string()),
            pinned_at_unix_ms: Some(400),
            read_by_ptids: Vec::new(),
            attempt_count: 0,
            next_attempt_at_unix_ms: Some(10),
            last_error_code: None,
            required_device_count: 0,
            delivered_device_count: 0,
            mentions_json: String::new(),
        });
        drop(connection);
        (store, expected)
    }

    fn assert_pin_projection_reads(
        store: &MobileMessagingStore,
        expected: &[ConversationMessageProjection],
    ) {
        assert_eq!(
            store
                .conversation_message_projections("conversation-1")
                .unwrap(),
            // ADR-3 interleaved order by timeline_at: the local message-public
            // (created 10) sorts first, then the timestamp-20 pair by sequence
            // (b-reply seq1 before a-root seq2), then 30/40/50.
            [5, 1, 0, 2, 3, 4]
                .map(|index| expected[index].clone())
                .to_vec()
        );
        assert_eq!(
            store
                .thread_message_projections("conversation-1", "a-root")
                .unwrap(),
            // Root stays first; replies interleave by timeline_at, so the local
            // message-public (10) precedes b-reply (20) and e-retracted (50).
            [0, 5, 1, 4].map(|index| expected[index].clone()).to_vec()
        );
        let mut before = None;
        for index in [3, 2, 1, 0] {
            assert_eq!(
                store
                    .search_message_projections("conversation-1", "hello", before, 1)
                    .unwrap(),
                vec![expected[index].clone()]
            );
            before = Some((
                expected[index].timestamp_unix_ms,
                expected[index].message_id.as_str(),
            ));
        }
        assert!(store
            .search_message_projections("conversation-1", "hello", before, 1)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn message_pin_enrichment_preserves_history_thread_and_search() {
        let (store, expected) = pin_projection_fixture();
        assert_pin_projection_reads(&store, &expected);
    }

    #[test]
    fn message_pin_enrichment_preserves_missing_pins_and_empty_results() {
        let (store, mut expected) = pin_projection_fixture();
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "DELETE FROM message_pins WHERE conversation_id = 'conversation-1'",
                [],
            )
            .unwrap();
        for message in &mut expected {
            message.pinned_by_ptid = None;
            message.pinned_at_unix_ms = None;
        }
        assert_pin_projection_reads(&store, &expected);
        assert!(store
            .conversation_message_projections("conversation-2")
            .unwrap()
            .is_empty());
        assert!(store
            .thread_message_projections("conversation-1", "missing")
            .unwrap()
            .is_empty());
        assert!(store
            .search_message_projections("conversation-1", "absent", None, 1)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn message_pin_enrichment_does_not_materialize_unrelated_pins() {
        let (store, expected) = pin_projection_fixture();
        let connection = store.connection.lock().unwrap();
        connection
            .execute_batch(
                "WITH RECURSIVE pins(number) AS (
                    VALUES(1) UNION ALL SELECT number + 1 FROM pins WHERE number < 512
                 )
                 INSERT INTO message_pins
                 SELECT 'conversation-1', 'unrelated-' || number, 'ptid:other', number
                 FROM pins;
                 INSERT INTO message_pins VALUES
                    ('conversation-1', 'unrelated-invalid', X'FF', 900);",
            )
            .unwrap();
        // A blob in an unrelated pin is a tripwire for decoding a whole-conversation list.
        drop(connection);
        assert_pin_projection_reads(&store, &expected);
        assert!(store
            .search_message_projections("conversation-1", "absent", None, 1)
            .unwrap()
            .is_empty());
        assert!(store
            .thread_message_projections("conversation-1", "missing")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn message_pin_enrichment_only_decodes_requested_search_pins() {
        let (store, expected) = pin_projection_fixture();
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "UPDATE message_pins SET pinned_at_unix_ms = X'FF'
                 WHERE conversation_id = 'conversation-1' AND message_id = 'b-reply'",
                [],
            )
            .unwrap();
        assert_eq!(
            store
                .search_message_projections("conversation-1", "hello", None, 2)
                .unwrap(),
            vec![expected[3].clone(), expected[2].clone()]
        );
        assert_eq!(
            store
                .thread_message_projections("conversation-1", "c-unpinned")
                .unwrap(),
            vec![expected[2].clone()]
        );
        assert!(store
            .search_message_projections("conversation-1", "hello", Some((30, "c-unpinned")), 1)
            .unwrap_err()
            .contains("Invalid column type"));
        assert!(store
            .conversation_message_projections("conversation-1")
            .unwrap_err()
            .contains("Invalid column type"));
        assert!(store
            .thread_message_projections("conversation-1", "a-root")
            .unwrap_err()
            .contains("Invalid column type"));
    }

    #[test]
    fn message_pin_enrichment_query_uses_composite_primary_key() {
        let store = store();
        let connection = store.connection.lock().unwrap();
        let plan = connection
            .query_row(
                &format!("EXPLAIN QUERY PLAN {MESSAGE_PIN_QUERY}"),
                params!["conversation-1", "a-root"],
                |row| row.get::<_, String>(3),
            )
            .unwrap();
        assert!(
            plan.contains("SEARCH message_pins USING PRIMARY KEY")
                && plan.contains("conversation_id=? AND message_id=?"),
            "pin lookup must seek the complete primary key: {plan}"
        );
    }

    fn assert_summary_matches_history(store: &MobileMessagingStore, actor: &str) {
        let history = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        let summary = store.conversation_summary("conversation-1", actor).unwrap();
        assert_eq!(summary.last_message.as_ref(), history.last());
        assert_eq!(
            summary.unread_count,
            history
                .iter()
                .filter(|message| {
                    message.sender_ptid != actor
                        && !message.retracted
                        && !message.read_by_ptids.iter().any(|reader| reader == actor)
                })
                .count() as u64
        );
    }

    #[test]
    fn conversation_summary_matches_committed_pending_and_read_cursors() {
        let (store, _) = pin_projection_fixture();
        for actor in ["ptid:alice", "ptid:bob", "ptid:carol"] {
            assert_summary_matches_history(&store, actor);
        }
        assert_eq!(
            store
                .conversation_summary("conversation-1", "ptid:bob")
                .unwrap()
                .unread_count,
            3
        );
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "DELETE FROM messaging_messages WHERE message_id = 'message-public'",
                [],
            )
            .unwrap();
        for actor in ["ptid:alice", "ptid:bob", "ptid:carol"] {
            assert_summary_matches_history(&store, actor);
        }
        let summary = store
            .conversation_summary("conversation-1", "ptid:bob")
            .unwrap();
        assert!(summary.last_message.unwrap().retracted);
        assert_eq!(summary.unread_count, 2);
    }

    #[test]
    fn conversation_summary_preserves_pending_promotion_and_timestamp_ties() {
        let store = store();
        // Same timeline timestamp for an authority row and a local row: the
        // canonical tie-break keeps the non-null sequence (authority) first.
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute_batch(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id, kind, name,
                        owner_ptid, membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES('conversation-1', 'station-1', '', 1, 'c', 'ptid:alice', 1, 0, 1, 1);
                     INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms
                     ) VALUES
                        ('conversation-1', 'event-auth', 1, 'auth-1',
                         'ptid:bob', 'bob-device', 'auth', 'accepted', 100, 100),
                        ('conversation-1', '', NULL, 'local-1',
                         'ptid:alice', 'alice-device', 'local', 'submitted', NULL, 100),
                        ('conversation-1', 'event-newer', 2, 'auth-2',
                         'ptid:bob', 'bob-device', 'newer', 'accepted', 200, 200);",
                )
                .unwrap();
        }
        let ids: Vec<String> = store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .into_iter()
            .map(|message| message.message_id)
            .collect();
        assert_eq!(ids, vec!["auth-1", "local-1", "auth-2"]);
        assert_eq!(
            store
                .conversation_summary("conversation-1", "ptid:alice")
                .unwrap()
                .last_message
                .unwrap()
                .message_id,
            "auth-2"
        );
        // Promotion updates the SAME row: it gains the authority event and a
        // sequence, and the timestamp tie is now resolved by sequence.
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "UPDATE messaging_messages
                     SET event_id = 'event-local', event_sequence = 3,
                         committed_at_unix_ms = 100, delivery_state = 'accepted'
                     WHERE conversation_id = 'conversation-1' AND message_id = 'local-1'",
                    [],
                )
                .unwrap();
        }
        let ids: Vec<String> = store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .into_iter()
            .map(|message| message.message_id)
            .collect();
        assert_eq!(ids, vec!["auth-1", "local-1", "auth-2"]);
        // No duplicate row is introduced by promotion.
        let count: i64 = {
            let connection = store.connection.lock().unwrap();
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_messages WHERE message_id = 'local-1'",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        };
        assert_eq!(count, 1);
    }

    #[test]
    fn conversation_summary_does_not_decode_unselected_history_or_enrichment() {
        let (store, _) = pin_projection_fixture();
        store
            .connection
            .lock()
            .unwrap()
            .execute_batch(
                "UPDATE messaging_messages SET plaintext = X'FF'
             WHERE message_id = 'b-reply';
             UPDATE message_pins SET actor_ptid = X'FF'
             WHERE conversation_id = 'conversation-1' AND message_id = 'a-root';",
            )
            .unwrap();
        let summary = store
            .conversation_summary("conversation-1", "ptid:bob")
            .unwrap();
        // ADR-3 interleaved order makes e-retracted (timeline 50) the newest
        // row; the corrupted b-reply / a-root pin are never decoded for it.
        assert_eq!(summary.last_message.unwrap().message_id, "e-retracted");
        assert_eq!(summary.unread_count, 3);
        assert!(store
            .conversation_message_projections("conversation-1")
            .is_err());
    }

    #[test]
    fn conversation_summary_is_empty_and_scope_validated() {
        let (store, _) = pin_projection_fixture();
        let summary = store.conversation_summary("empty", "ptid:alice").unwrap();
        assert!(summary.last_message.is_none());
        assert_eq!(summary.unread_count, 0);
        assert!(store.conversation_summary("", "ptid:alice").is_err());
        assert!(store.conversation_summary("conversation-1", " ").is_err());
    }

    #[test]
    fn retract_hides_plaintext_and_removes_search_projection() {
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        let retract_hash = [17u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-retract",
            "event-retract",
            "conversation-1",
            2,
            1,
            &retract_hash,
            b"retract",
            21,
        )
        .unwrap();
        let retract = InteractionReceiveCommit {
            item_id: "item-retract",
            event_id: "event-retract",
            command_id: "remote-retract-command",
            conversation_id: "conversation-1",
            event_sequence: 2,
            lane_sequence: 2,
            consumer_epoch: 1,
            payload_sha256: &retract_hash,
            event_hash: &retract_hash,
            previous_event_hash: &first_hash,
            message_id: "message-public",
            mutation: InteractionMutation::Retract,
            mls_session_state: None,
            membership_epoch: 1,
            mls_epoch: 0,
            receipt_id: "receipt-retract",
            receipt_bytes: b"receipt",
            consumed_at_unix_ms: 22,
        };

        assert_eq!(
            MessagingRepository::commit_interaction_event(&store, &retract).unwrap(),
            ReceiveCommitResult::Committed
        );
        let messages = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        assert_eq!(messages.len(), 1);
        assert!(messages[0].retracted);
        assert!(messages[0].plaintext.is_empty());
        assert!(messages[0].edited_text.is_none());
        assert!(messages[0].attachments.is_empty());
        assert!(store
            .search_message_projections("conversation-1", "hello", None, 10)
            .unwrap()
            .is_empty());
        let connection = store.connection.lock().unwrap();
        let raw_projection = connection
            .query_row(
                "SELECT plaintext, edited_text, retracted
                 FROM messaging_messages
                 WHERE conversation_id = 'conversation-1'
                   AND message_id = 'message-public'",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, bool>(2)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(raw_projection, (String::new(), None, true));
        assert_eq!(
            connection
                .query_row(
                    "SELECT kind, authority_sequence, authority_event_hash
                     FROM message_redaction_tombstones
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, Vec<u8>>(2)?,
                        ))
                    },
                )
                .unwrap(),
            ("retracted".to_string(), 2, retract_hash.to_vec())
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT state FROM chat_cleanup_journal
                     WHERE operation_id = 'retract:event-retract'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "compacting"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_consumption_markers
                     WHERE item_id = 'item-retract'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1
        );
        drop(connection);
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 1));
    }

    #[test]
    fn redaction_after_retention_advances_without_a_projection_row() {
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "DELETE FROM messaging_messages
                 WHERE conversation_id = 'conversation-1'
                   AND message_id = 'message-public'",
                [],
            )
            .unwrap();
        let redaction_hash = [29_u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-post-retention-redaction",
            "event-post-retention-redaction",
            "conversation-1",
            2,
            1,
            &redaction_hash,
            b"redaction",
            21,
        )
        .unwrap();

        assert_eq!(
            MessagingRepository::commit_interaction_event(
                &store,
                &InteractionReceiveCommit {
                    item_id: "item-post-retention-redaction",
                    event_id: "event-post-retention-redaction",
                    command_id: "remote-post-retention-redaction",
                    conversation_id: "conversation-1",
                    event_sequence: 2,
                    lane_sequence: 2,
                    consumer_epoch: 1,
                    payload_sha256: &redaction_hash,
                    event_hash: &redaction_hash,
                    previous_event_hash: &first_hash,
                    message_id: "message-public",
                    mutation: InteractionMutation::Retract,
                    mls_session_state: None,
                    membership_epoch: 1,
                    mls_epoch: 0,
                    receipt_id: "receipt-post-retention-redaction",
                    receipt_bytes: b"receipt",
                    consumed_at_unix_ms: 22,
                },
            )
            .unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 1));
        assert!(MessagingRepository::consumption_marker_matches(
            &store,
            "item-post-retention-redaction",
            &redaction_hash,
        )
        .unwrap());
        assert_eq!(
            store
                .connection
                .lock()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM message_redaction_tombstones
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-public'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1
        );
    }

    #[test]
    fn redaction_physical_measurement_includes_transfer_and_journal_paths() {
        let store = store();
        let root =
            std::env::temp_dir().join(format!("mobile-redaction-measurement-{}", Ulid::new()));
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
            ..attachment_upload_transfer()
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
        let store = store();
        seed_pending_public_message(&store);
        let first_hash = commit_public_message(&store);
        let root = std::env::temp_dir().join(format!("mobile-redaction-{}", Ulid::new()));
        let path = root.join("attachment.bin");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&path, b"redacted attachment").unwrap();
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_attachment_projections(
                        message_id, attachment_id, object_id, storage_ref,
                        filename, mime_type, content_kind, duration_ms,
                        plaintext_size, plaintext_sha256,
                        object_key, base_nonce, descriptor_bytes,
                        availability_state, local_cache_path
                     ) VALUES (
                        'message-public', 'attachment-redacted', 'object-1', 'storage-1',
                        'secret.bin', 'application/octet-stream', 1, 0, 19, zeroblob(32),
                        zeroblob(32), zeroblob(12), X'01', 'local', ?1
                     )",
                    params![path.to_string_lossy()],
                )
                .unwrap();
        }
        let retract_hash = [27_u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-redaction-file",
            "event-redaction-file",
            "conversation-1",
            2,
            1,
            &retract_hash,
            b"retract",
            21,
        )
        .unwrap();
        MessagingRepository::commit_interaction_event(
            &store,
            &InteractionReceiveCommit {
                item_id: "item-redaction-file",
                event_id: "event-redaction-file",
                command_id: "remote-redaction-file",
                conversation_id: "conversation-1",
                event_sequence: 2,
                lane_sequence: 2,
                consumer_epoch: 1,
                payload_sha256: &retract_hash,
                event_hash: &retract_hash,
                previous_event_hash: &first_hash,
                message_id: "message-public",
                mutation: InteractionMutation::Retract,
                mls_session_state: None,
                membership_epoch: 1,
                mls_epoch: 0,
                receipt_id: "receipt-redaction-file",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 22,
            },
        )
        .unwrap();

        assert!(path.is_file());
        assert_eq!(store.lane_checkpoint().unwrap(), (2, 1));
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
            23,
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
                24,
            )
            .unwrap();
        let retry = store
            .update_cache_cleanup_operation(
                &operations[0].operation_id,
                ChatStorageOperationState::DeletingFiles,
                None,
                None,
                24,
            )
            .unwrap();
        let progress = messaging_core::storage_governance::cache::execute_cache_cleanup(
            &store,
            &NativeMessagingFilesystem,
            &retry,
            &[path_ref(&root)],
            &[],
            25,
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
                26,
            )
            .unwrap();
        assert_eq!(
            store.pending_redaction_cleanup_operations().unwrap()[0].state,
            ChatStorageOperationState::CompactionPending
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn metadata_outbound_commit_rejects_stale_authority_without_partial_writes() {
        let store = store();
        seed_pending_public_message(&store);
        commit_public_message(&store);
        let error = MetadataInteractionRepository::persist_metadata_interaction(
            &store,
            &MetadataInteractionCommit {
                logical_intent_id: "stale-interaction",
                replaces_command_id: None,
                command_id: "stale-interaction",
                conversation_id: "conversation-1",
                target_message_id: "message-public",
                interaction_kind: "pin",
                command_bytes: b"stale-command",
                delivery_plan_sha256: &[16; 32],
                expected_authority_sequence: 0,
                expected_authority_hash: &[],
                created_at_unix_ms: 24,
            },
        )
        .unwrap_err();
        assert_eq!(
            error,
            "mobile messaging authority head changed during send preparation"
        );
        let connection = store.connection.lock().unwrap();
        for table in [
            "messaging_local_commands",
            "messaging_command_outbox",
            "messaging_command_attempts",
            "messaging_interaction_intents",
        ] {
            let count = connection
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE command_id = 'stale-interaction'"),
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap();
            assert_eq!(count, 0, "table {table}");
        }
    }

    #[test]
    fn mls_outbound_key_packages_and_startup_state_are_durable() {
        let store = store();
        activate_device(&store);
        let private_content = encode_message_private_content("hello group", &[]).unwrap();
        let stale_projection = PendingSenderProjection {
            command_id: "stale-mls-send",
            conversation_id: "group-1",
            conversation_kind: 2,
            message_id: "stale-message",
            sender_ptid: "ptid:alice",
            sender_device_id: "alice-device",
            plaintext: "stale group message",
            reply_to_message_id: "",
            thread_root_message_id: "",
            attachments: &[],
            private_content: &private_content,
            delivery_plan_sha256: &[20; 32],
            created_at_unix_ms: 29,
            required_device_count: 0,
        };
        assert!(MlsOutboundRepository::persist_mls_outbound_send(
            &store,
            &MlsOutboundSendCommit {
                command_bytes: b"stale-mls-command",
                expected_authority_sequence: 1,
                expected_authority_hash: &[19; 32],
                session_state: b"stale-mls-session",
                membership_epoch: 1,
                mls_epoch: 1,
                projection: stale_projection,
            },
        )
        .is_err());
        assert!(MessagingRepository::next_command(&store, 29)
            .unwrap()
            .is_none());
        let projection = PendingSenderProjection {
            command_id: "command-mls-send",
            conversation_id: "group-1",
            conversation_kind: 2,
            message_id: "message-mls-send",
            sender_ptid: "ptid:alice",
            sender_device_id: "alice-device",
            plaintext: "hello group",
            reply_to_message_id: "",
            thread_root_message_id: "",
            attachments: &[],
            private_content: &private_content,
            delivery_plan_sha256: &[21; 32],
            created_at_unix_ms: 30,
            required_device_count: 0,
        };
        MlsOutboundRepository::persist_mls_outbound_send(
            &store,
            &MlsOutboundSendCommit {
                command_bytes: b"mls-command",
                expected_authority_sequence: 0,
                expected_authority_hash: &[],
                session_state: b"mls-session",
                membership_epoch: 1,
                mls_epoch: 1,
                projection,
            },
        )
        .unwrap();
        assert_eq!(
            MlsStartupRepository::list_mls_session_states(&store).unwrap(),
            vec![("group-1".to_string(), b"mls-session".to_vec())]
        );
        assert_eq!(
            MessagingRepository::next_command(&store, 30)
                .unwrap()
                .unwrap()
                .command_id,
            "command-mls-send"
        );

        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: None,
                command_id: "command-transition",
                conversation_id: "group-2",
                transition_id: "transition-1",
                delivery_plan_sha256: &[22; 32],
                command_bytes: b"transition-command",
                pending_transition_state: b"pending-transition",
                created_at_unix_ms: 31,
            },
        )
        .unwrap();
        assert_eq!(
            MlsStartupRepository::list_pending_mls_transitions(&store).unwrap(),
            vec![("group-2".to_string(), b"pending-transition".to_vec())]
        );

        MlsKeyPackageRepository::install_fresh_mls_key_packages(
            &store,
            &[b"package-1".to_vec(), b"package-2".to_vec()],
            b"provider-pool",
            32,
        )
        .unwrap();
        let packages = MlsKeyPackageRepository::pending_mls_key_packages(&store).unwrap();
        assert_eq!(packages.len(), 2);
        MlsKeyPackageRepository::complete_mls_key_package_publication(
            &store,
            &packages[0].package_id,
        )
        .unwrap();
        assert_eq!(
            MlsKeyPackageRepository::pending_mls_key_packages(&store)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            MlsStartupRepository::load_mls_join_provider_pool(&store).unwrap(),
            Some(b"provider-pool".to_vec())
        );
    }

    #[test]
    fn mls_join_application_and_retirement_commit_atomically() {
        let store = store();
        let join_hash = [31u8; 32];
        MlsInboundRepository::persist_claimed_item(
            &store,
            "item-join",
            "event-join",
            "group-1",
            1,
            1,
            &[30; 32],
            b"welcome",
            40,
        )
        .unwrap();
        let joined = MlsConversationProjection {
            conversation_id: "group-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: 2,
            name: "Group".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![
                authority_member("ptid:alice", 1),
                authority_member("ptid:bob", 2),
            ],
            membership_epoch: 3,
            mls_epoch: 3,
            active: true,
            updated_at_unix_ms: 40,
        };
        assert_eq!(
            MlsInboundRepository::commit_mls_transition_receive(
                &store,
                &MlsTransitionReceiveCommit {
                    item_id: "item-join",
                    event_id: "event-join",
                    conversation_id: "group-1",
                    event_sequence: 9,
                    lane_sequence: 1,
                    consumer_epoch: 1,
                    payload_sha256: &[30; 32],
                    event_hash: &join_hash,
                    previous_event_hash: &[29; 32],
                    transition_id: "transition-join",
                    transition_kind: 2,
                    session_state: b"joined-session",
                    provider_pool_state: Some(b"joined-provider-pool"),
                    from_membership_epoch: 2,
                    to_membership_epoch: 3,
                    from_mls_epoch: 2,
                    to_mls_epoch: 3,
                    authority_projection: &joined,
                    allow_join_checkpoint: true,
                    receipt_id: "receipt-join",
                    receipt_bytes: b"receipt",
                    consumed_at_unix_ms: 41,
                },
            )
            .unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            MlsInboundRepository::load_mls_session_state(&store, "group-1").unwrap(),
            Some(b"joined-session".to_vec())
        );

        let application_hash = [32u8; 32];
        MlsInboundRepository::persist_claimed_item(
            &store,
            "item-application",
            "event-application",
            "group-1",
            2,
            1,
            &[32; 32],
            b"application",
            42,
        )
        .unwrap();
        let message = MlsMessageProjection {
            conversation_id: "group-1".into(),
            event_id: "event-application".into(),
            event_sequence: 10,
            message_id: "message-mls".into(),
            sender_ptid: "ptid:bob".into(),
            sender_device_id: "bob-device".into(),
            plaintext: "hello".into(),
            attachments: vec![],
            committed_at_unix_ms: 43,
            reply_to_message_id: None,
            thread_root_message_id: None,
            mentions: MessageMentions::empty(),
        };
        MlsInboundRepository::commit_mls_application(
            &store,
            &MlsApplicationReceiveCommit {
                item_id: "item-application",
                event_id: "event-application",
                conversation_id: "group-1",
                lane_sequence: 2,
                consumer_epoch: 1,
                payload_sha256: &[32; 32],
                event_hash: &application_hash,
                previous_event_hash: &join_hash,
                session_state: b"application-session",
                membership_epoch: 3,
                mls_epoch: 3,
                projection: &message,
                receipt_id: "receipt-application",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 43,
            },
        )
        .unwrap();

        let retirement_hash = [33u8; 32];
        MlsInboundRepository::persist_claimed_item(
            &store,
            "item-retirement",
            "event-retirement",
            "group-1",
            3,
            1,
            &[33; 32],
            b"retirement",
            44,
        )
        .unwrap();
        let retired = MlsConversationProjection {
            active: false,
            membership_epoch: 4,
            mls_epoch: 4,
            members: vec![authority_member("ptid:bob", 1)],
            updated_at_unix_ms: 44,
            ..joined
        };
        MlsInboundRepository::commit_mls_retirement(
            &store,
            &MlsRetirementReceiveCommit {
                item_id: "item-retirement",
                event_id: "event-retirement",
                conversation_id: "group-1",
                event_sequence: 11,
                lane_sequence: 3,
                consumer_epoch: 1,
                payload_sha256: &[33; 32],
                event_hash: &retirement_hash,
                previous_event_hash: &application_hash,
                transition_id: "transition-retire",
                endpoint_ptid: "ptid:alice",
                endpoint_device_id: "alice-device",
                membership_epoch: 4,
                mls_epoch: 4,
                projection: &retired,
                receipt_id: "receipt-retirement",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 44,
            },
        )
        .unwrap();
        assert!(
            MlsInboundRepository::load_mls_session_state(&store, "group-1")
                .unwrap()
                .is_none()
        );
        assert!(MlsInboundRepository::has_mls_retired_checkpoint(&store, "group-1").unwrap());
        assert!(!MessagingRepository::conversation_projections(&store).unwrap()[0].active);
        assert_eq!(
            MessagingRepository::lane_checkpoint(&store).unwrap(),
            (3, 1)
        );
    }

    #[test]
    fn authority_event_allows_only_retired_rejoin_checkpoint_across_gap() {
        let store = store();
        let mut connection = store.connection.lock().unwrap();
        let transaction = connection.transaction().unwrap();
        let retired_hash = [51u8; 32];
        let rejoin_hash = [59u8; 32];
        let skipped_previous_hash = [58u8; 32];
        transaction
            .execute(
                "INSERT INTO messaging_authority_heads(
                    conversation_id, event_sequence, event_hash, updated_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4)",
                params!["group-rejoin", 4_i64, retired_hash.as_slice(), 100_i64],
            )
            .unwrap();

        assert_eq!(
            validate_authority_event(
                &transaction,
                "group-rejoin",
                9,
                &rejoin_hash,
                &skipped_previous_hash,
                true,
            )
            .unwrap_err(),
            "mobile messaging MLS rejoin checkpoint does not match retired state",
        );

        transaction
            .execute(
                "INSERT INTO messaging_mls_retired_checkpoints(
                    conversation_id, transition_id, event_id,
                    retirement_sequence, retirement_hash,
                    endpoint_ptid, endpoint_device_id,
                    membership_epoch, mls_epoch, retired_at_unix_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    "group-rejoin",
                    "transition-retire",
                    "event-retire",
                    4_i64,
                    retired_hash.as_slice(),
                    "ptid:bob",
                    "bob-device",
                    2_i64,
                    2_i64,
                    100_i64,
                ],
            )
            .unwrap();

        transaction
            .execute(
                "UPDATE messaging_mls_retired_checkpoints
                 SET retirement_hash = ?2
                 WHERE conversation_id = ?1",
                params!["group-rejoin", [52u8; 32].as_slice()],
            )
            .unwrap();
        assert_eq!(
            validate_authority_event(
                &transaction,
                "group-rejoin",
                9,
                &rejoin_hash,
                &skipped_previous_hash,
                true,
            )
            .unwrap_err(),
            "mobile messaging MLS rejoin checkpoint does not match retired state",
        );
        transaction
            .execute(
                "UPDATE messaging_mls_retired_checkpoints
                 SET retirement_hash = ?2
                 WHERE conversation_id = ?1",
                params!["group-rejoin", retired_hash.as_slice()],
            )
            .unwrap();

        validate_authority_event(
            &transaction,
            "group-rejoin",
            9,
            &rejoin_hash,
            &skipped_previous_hash,
            true,
        )
        .unwrap();
        assert_eq!(
            validate_authority_event(
                &transaction,
                "group-rejoin",
                5,
                &rejoin_hash,
                &skipped_previous_hash,
                true,
            )
            .unwrap_err(),
            "mobile messaging authority event chain is not contiguous",
        );
    }

    #[test]
    fn mls_sender_transition_consumes_exact_pending_state() {
        let store = store();
        let initial_hash = [41u8; 32];
        MessagingRepository::persist_claimed_item(
            &store,
            "item-conversation",
            "event-conversation",
            "group-1",
            1,
            1,
            &[40; 32],
            b"conversation",
            50,
        )
        .unwrap();
        let conversation = ConversationProjection {
            conversation_id: "group-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: 2,
            name: "Group".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![
                authority_member("ptid:alice", MemberRole::Owner as i32),
                authority_member("ptid:bob", MemberRole::Member as i32),
                authority_member("ptid:charlie", MemberRole::Member as i32),
            ],
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 50,
        };
        MessagingRepository::commit_conversation_state(
            &store,
            &ConversationStateReceiveCommit {
                item_id: "item-conversation",
                event_id: "event-conversation",
                conversation_id: "group-1",
                event_sequence: 1,
                lane_sequence: 1,
                consumer_epoch: 1,
                payload_sha256: &[40; 32],
                event_hash: &initial_hash,
                previous_event_hash: &[],
                projection: &conversation,
                receipt_id: "receipt-conversation",
                receipt_bytes: b"receipt",
                consumed_at_unix_ms: 50,
            },
        )
        .unwrap();
        MlsTransitionRepository::persist_mls_transition(
            &store,
            &MlsTransitionSendCommit {
                logical_intent_id: None,
                command_id: "command-transition",
                conversation_id: "group-1",
                transition_id: "transition-1",
                delivery_plan_sha256: &[42; 32],
                command_bytes: b"transition-command",
                pending_transition_state: b"pending-transition",
                created_at_unix_ms: 51,
            },
        )
        .unwrap();
        let committed_hash = [43u8; 32];
        MlsInboundRepository::persist_claimed_item(
            &store,
            "item-transition",
            "event-transition",
            "group-1",
            2,
            1,
            &[43; 32],
            b"transition-marker",
            52,
        )
        .unwrap();
        let authority_projection = MlsConversationProjection {
            conversation_id: "group-1".into(),
            authority_station_id: "station-1".into(),
            federation_id: "federation-1".into(),
            kind: ConversationKind::Group as i32,
            name: "Group".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            members: vec![
                authority_member("ptid:alice", MemberRole::Owner as i32),
                authority_member("ptid:bob", MemberRole::Member as i32),
            ],
            membership_epoch: 2,
            mls_epoch: 2,
            active: true,
            updated_at_unix_ms: 52,
        };
        assert_eq!(
            MlsInboundRepository::commit_mls_sender_transition(
                &store,
                &MlsSenderTransitionReceiveCommit {
                    item_id: "item-transition",
                    event_id: "event-transition",
                    conversation_id: "group-1",
                    command_id: "command-transition",
                    transition_id: "transition-1",
                    event_sequence: 2,
                    lane_sequence: 2,
                    consumer_epoch: 1,
                    payload_sha256: &[43; 32],
                    event_hash: &committed_hash,
                    previous_event_hash: &initial_hash,
                    session_state: b"committed-session",
                    membership_epoch: 2,
                    mls_epoch: 2,
                    authority_projection: &authority_projection,
                    receipt_id: "receipt-transition",
                    receipt_bytes: b"receipt",
                    consumed_at_unix_ms: 52,
                },
            )
            .unwrap(),
            ReceiveCommitResult::Committed
        );
        assert!(
            MlsInboundRepository::pending_mls_transition(&store, "group-1")
                .unwrap()
                .is_none()
        );
        assert_eq!(
            MlsInboundRepository::load_mls_session_state(&store, "group-1").unwrap(),
            Some(b"committed-session".to_vec())
        );
        let members = store
            .connection
            .lock()
            .unwrap()
            .prepare(
                "SELECT ptid FROM messaging_conversation_members
                 WHERE conversation_id = ?1 ORDER BY ptid",
            )
            .unwrap()
            .query_map(params!["group-1"], |row| row.get::<_, String>(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(
            members,
            vec!["ptid:alice".to_string(), "ptid:bob".to_string()]
        );
    }

    #[test]
    fn mls_sender_genesis_atomically_commits_projection_session_and_marker() {
        let store = store();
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
        MlsInboundRepository::persist_claimed_item(
            &store,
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
        let projection = MlsConversationProjection {
            conversation_id: "group-genesis".to_string(),
            authority_station_id: "station-authority".to_string(),
            federation_id: "federation-1".to_string(),
            kind: ConversationKind::Group as i32,
            name: "Genesis group".to_string(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".to_string(),
            members: vec![
                authority_member("ptid:alice", MemberRole::Owner as i32),
                authority_member("ptid:bob", MemberRole::Member as i32),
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
            MlsInboundRepository::commit_mls_sender_transition(&store, &commit).unwrap(),
            ReceiveCommitResult::Committed
        );
        assert_eq!(
            MlsInboundRepository::commit_mls_sender_transition(&store, &commit).unwrap(),
            ReceiveCommitResult::AlreadyCommitted
        );
        assert_eq!(
            MlsInboundRepository::load_mls_session_state(&store, "group-genesis").unwrap(),
            Some(b"committed-genesis-state".to_vec())
        );
        assert!(
            MlsInboundRepository::pending_mls_transition(&store, "group-genesis")
                .unwrap()
                .is_none()
        );
        let conversations = MessagingRepository::conversation_projections(&store).unwrap();
        assert_eq!(conversations.len(), 1);
        assert_eq!(conversations[0].conversation_id, "group-genesis");
        assert_eq!(conversations[0].federation_id, "federation-1");
        assert_eq!(
            MessagingRepository::lane_checkpoint(&store).unwrap(),
            (1, 1)
        );
        let roles = store
            .connection
            .lock()
            .unwrap()
            .prepare(
                "SELECT ptid, role FROM messaging_conversation_members
                 WHERE conversation_id = ?1 ORDER BY ptid",
            )
            .unwrap()
            .query_map(params!["group-genesis"], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i32>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(
            roles,
            vec![
                ("ptid:alice".to_string(), MemberRole::Owner as i32),
                ("ptid:bob".to_string(), MemberRole::Member as i32),
            ]
        );
    }

    #[test]
    fn direct_outbound_commit_rejects_stale_ratchet_state_atomically() {
        let store = store();
        let previous = direct_session(0);
        upsert_direct_session(&store.connection.lock().unwrap(), &previous).unwrap();
        let private_content = encode_message_private_content("hello", &[]).unwrap();
        let mut advanced = previous.clone();
        advanced.ratchet.n_send = 1;
        advanced.updated_at_unix_ms = 30;
        let first_projection = PendingSenderProjection {
            command_id: "command-direct-1",
            conversation_id: "conversation-1",
            conversation_kind: 1,
            message_id: "message-direct-1",
            sender_ptid: "ptid:alice",
            sender_device_id: "alice-device",
            plaintext: "hello",
            reply_to_message_id: "",
            thread_root_message_id: "",
            attachments: &[],
            private_content: &private_content,
            delivery_plan_sha256: &[61; 32],
            created_at_unix_ms: 30,
            required_device_count: 0,
        };
        DirectOutboundRepository::persist_direct_outbound_send(
            &store,
            &DirectOutboundSendCommit {
                command_bytes: b"command-direct-1",
                expected_authority_sequence: 0,
                expected_authority_hash: &[],
                session_advances: &[DirectSessionAdvance {
                    previous: Some(previous.clone()),
                    advanced: advanced.clone(),
                    session_init: None,
                }],
                projection: first_projection,
            },
        )
        .unwrap();

        let stale_projection = PendingSenderProjection {
            command_id: "command-direct-2",
            conversation_id: "conversation-1",
            conversation_kind: 1,
            message_id: "message-direct-2",
            sender_ptid: "ptid:alice",
            sender_device_id: "alice-device",
            plaintext: "hello",
            reply_to_message_id: "",
            thread_root_message_id: "",
            attachments: &[],
            private_content: &private_content,
            delivery_plan_sha256: &[62; 32],
            created_at_unix_ms: 31,
            required_device_count: 0,
        };
        let error = DirectOutboundRepository::persist_direct_outbound_send(
            &store,
            &DirectOutboundSendCommit {
                command_bytes: b"command-direct-2",
                expected_authority_sequence: 0,
                expected_authority_hash: &[],
                session_advances: &[DirectSessionAdvance {
                    previous: Some(previous),
                    advanced,
                    session_init: None,
                }],
                projection: stale_projection,
            },
        )
        .unwrap_err();
        assert_eq!(
            error,
            "mobile messaging Direct session changed during send preparation"
        );
        assert_eq!(
            store
                .connection
                .lock()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM messaging_local_commands
                     WHERE command_id = 'command-direct-2'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn enrollment_gates_prekeys_and_receipt_dispatch_state_is_exact_byte_bound() {
        let store = store();
        let identity = generate_fresh_device_identity("ptid:alice", [42; 32], 1).unwrap();
        let device = identity
            .enrollment
            .certificate
            .device
            .as_ref()
            .unwrap()
            .clone();
        DeviceEnrollmentRepository::install_fresh_device_identity(&store, &identity).unwrap();
        assert_eq!(
            DeviceEnrollmentRepository::pending_device_enrollment(&store)
                .unwrap()
                .unwrap(),
            identity.enrollment
        );
        assert!(PreKeyRepository::install_fresh_prekey_bundle(
            &store,
            7,
            &[8; 32],
            &[(1, [10; 32])],
            20,
        )
        .is_err());

        DeviceEnrollmentRepository::complete_device_enrollment(&store, &device.device_id).unwrap();
        let (active_enrollment, active_signing_key) =
            store.active_device_signing_identity().unwrap();
        assert_eq!(active_enrollment, identity.enrollment);
        assert_eq!(active_signing_key.device_id(), device.device_id);
        assert_eq!(
            active_signing_key.verifying_key().as_bytes(),
            active_enrollment
                .certificate
                .device_signing_public_key
                .as_slice()
        );
        PreKeyRepository::install_fresh_prekey_bundle(&store, 7, &[8; 32], &[(1, [10; 32])], 20)
            .unwrap();
        let bundle = PreKeyRepository::pending_prekey_bundle(&store)
            .unwrap()
            .unwrap();
        assert_eq!(bundle.signed_prekey_id, 7);
        assert_eq!(bundle.one_time_prekeys, vec![(1, [10; 32])]);
        PreKeyRepository::complete_prekey_publication(&store, 7).unwrap();
        assert!(PreKeyRepository::pending_prekey_bundle(&store)
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .connection
                .lock()
                .unwrap()
                .query_row(
                    "SELECT one_time_prekey_high_watermark
                     FROM messaging_prekey_bundle WHERE id = 1",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1
        );

        let receipt = DeviceConsumptionReceipt {
            receipt_id: "device-consumed:item-1".to_string(),
            conversation_id: "conversation-1".to_string(),
            event_id: "event-1".to_string(),
            consumer: Some(messaging_core::proto::chat::CryptoEndpoint {
                ptid: "ptid:alice".to_string(),
                device_id: device.device_id,
            }),
            event_sequence: 1,
            lane_sequence: 1,
            payload_sha256: vec![1; 32],
            consumed_at: Some(prost_types::Timestamp {
                seconds: 0,
                nanos: 30_000_000,
            }),
        };
        let receipt_bytes = receipt.encode_to_vec();
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES ('device-consumed:item-1', 'event-1', ?1, 'pending', 30)",
                params![receipt_bytes],
            )
            .unwrap();
        let entry = DeliveryReceiptRepository::next_delivery_receipt(&store)
            .unwrap()
            .unwrap();
        let receipt_id = entry.receipt_id;
        let pending_bytes = entry.receipt_bytes;
        let pending = DeviceConsumptionReceipt::decode(pending_bytes.as_slice()).unwrap();
        assert_eq!(pending, receipt);
        assert!(DeliveryReceiptRepository::mark_delivery_receipt_submitted(
            &store,
            &receipt_id,
            b"wrong",
        )
        .is_err());
        DeliveryReceiptRepository::mark_delivery_receipt_submitted(
            &store,
            &receipt_id,
            &pending_bytes,
        )
        .unwrap();
        assert!(DeliveryReceiptRepository::next_delivery_receipt(&store)
            .unwrap()
            .is_none());

        let rejected_receipt = DeviceConsumptionReceipt {
            receipt_id: "device-consumed:item-2".to_string(),
            event_id: "event-2".to_string(),
            ..receipt.clone()
        };
        let rejected_bytes = rejected_receipt.encode_to_vec();
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO messaging_receipt_outbox(
                    receipt_id, event_id, receipt_bytes, state, created_at_unix_ms
                 ) VALUES ('device-consumed:item-2', 'event-2', ?1, 'pending', 31)",
                params![rejected_bytes],
            )
            .unwrap();
        DeliveryReceiptRepository::mark_delivery_receipt_rejected(
            &store,
            "device-consumed:item-2",
            &rejected_bytes,
            "CONVERSATION_INTERACTION_UNAUTHORIZED",
        )
        .unwrap();
        assert!(DeliveryReceiptRepository::next_delivery_receipt(&store)
            .unwrap()
            .is_none());
        let (state, error_code, updated_at_unix_ms) = store
            .connection
            .lock()
            .unwrap()
            .query_row(
                "SELECT state, last_error_code, updated_at_unix_ms
                 FROM messaging_receipt_outbox
                 WHERE receipt_id = 'device-consumed:item-2'",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(state, "rejected");
        assert_eq!(error_code, "CONVERSATION_INTERACTION_UNAUTHORIZED");
        assert!(updated_at_unix_ms > 0);
    }

    fn recovered_archive() -> messaging_core::recovery::MessagingRecoveryArchive {
        messaging_core::recovery::MessagingRecoveryArchive {
            ptid: "ptid:alice".into(),
            actor_identity_seed: [7; 32],
            actor_profile_version: 4,
            conversations: vec![],
            messages: vec![],
            retention_floors: vec![],
            authority_heads: vec![],
            redaction_tombstones: vec![],
            attachments: vec![],
            trust: vec![],
        }
    }

    fn replacement_identity(pending: &FreshDeviceIdentityState) -> FreshDeviceIdentityState {
        messaging_core::identity::enrollment::generate_device_identity_for_device_from_parts(
            "ptid:alice", "session-device", &[7; 32], 4, Some(&pending.device_signing_seed),
        ).unwrap()
    }

    #[cfg(feature = "acceptance-harness")]
    fn archive_observer_fixture(redacted: bool) -> (MobileMessagingStore, AcceptanceArchiveSelection) {
        use messaging_core::recovery::{
            RecoveryAuthorityHead, RecoveryConversationProjection, RecoveryMessageProjection,
        };
        let store = store();
        let pending = generate_fresh_device_identity_for_device(
            "ptid:alice", "session-device", [3; 32], 1,
        ).unwrap();
        DeviceEnrollmentRepository::install_fresh_device_identity(&store, &pending).unwrap();
        let mut archive = recovered_archive();
        archive.conversations.push(RecoveryConversationProjection {
            conversation_id: "archive-conversation".into(),
            authority_station_id: "station-1".into(),
            federation_id: String::new(),
            scope_kind: messaging_core::proto::chat::ConversationScopeKind::Local as i32,
            kind: ConversationKind::Direct as i32,
            name: "Archive".into(),
            description: String::new(),
            avatar_object_id: String::new(),
            owner_ptid: "ptid:alice".into(),
            member_ptids: vec!["ptid:alice".into(), "ptid:bob".into()],
            member_roles: std::collections::BTreeMap::from([
                ("ptid:alice".into(), MemberRole::Owner as i32),
                ("ptid:bob".into(), MemberRole::Member as i32),
            ]),
            membership_epoch: 1,
            mls_epoch: 1,
            active: true,
            updated_at_unix_ms: 1_000,
        });
        archive.messages.push(RecoveryMessageProjection {
            conversation_id: "archive-conversation".into(),
            event_id: "original-event".into(),
            event_sequence: 2,
            authority_event_hash: vec![5; 32],
            message_id: "original-message".into(),
            sender_ptid: "ptid:alice".into(),
            sender_device_id: "original-device".into(),
            plaintext: "original-only body".into(),
            edited_text: None,
            edited_at_unix_ms: None,
            reply_to_message_id: None,
            thread_root_message_id: None,
            retracted: false,
            committed_at_unix_ms: 1_000,
        });
        let mut reply = archive.messages[0].clone();
        reply.event_id = "reply-event".into();
        reply.event_sequence = 3;
        reply.authority_event_hash = vec![6; 32];
        reply.message_id = "reply-message".into();
        reply.plaintext = "reply-original-only body".into();
        reply.edited_text = Some("edited-only body".into());
        reply.edited_at_unix_ms = Some(3_000);
        reply.reply_to_message_id = Some("original-message".into());
        reply.thread_root_message_id = Some("original-message".into());
        reply.committed_at_unix_ms = 2_000;
        archive.messages.push(reply);
        archive.authority_heads.push(RecoveryAuthorityHead {
            conversation_id: "archive-conversation".into(),
            event_sequence: 4,
            event_hash: vec![7; 32],
            updated_at_unix_ms: 3_000,
        });
        let reconciliation = messaging_core::recovery::RecoveryReconciliation {
            redactions: if redacted {
                vec![messaging_core::recovery::RecoveryMessageRedactionTombstone {
                    conversation_id: "archive-conversation".into(),
                    message_id: "reply-message".into(),
                    kind: "retracted".into(),
                    authority_sequence: 5,
                    authority_event_hash: vec![8; 32],
                    applied_at_unix_ms: 5_000,
                }]
            } else {
                vec![]
            },
        };
        store.replace_fresh_install_identity(
            &replacement_identity(&pending), &archive, &reconciliation, None,
        ).unwrap();
        (store, AcceptanceArchiveSelection {
            conversation_id: "archive-conversation".into(),
            message_ids: vec!["original-message".into(), "reply-message".into()],
        })
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_preserves_station_time_when_local_consumption_is_later() {
        let store = store();
        seed_pending_public_message(&store);
        let hash = commit_public_message_with_consumed_at(&store, 30);
        let selection = AcceptanceArchiveSelection {
            conversation_id: "conversation-1".into(),
            message_ids: vec!["message-public".into()],
        };
        let persisted_times: (i64, i64) = store.connection.lock().unwrap().query_row(
            "SELECT message.committed_at_unix_ms, authority.committed_at_unix_ms
             FROM messaging_messages message
             JOIN messaging_authority_events authority
               ON authority.conversation_id = message.conversation_id
              AND authority.event_id = message.event_id
             WHERE message.message_id = 'message-public'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert_eq!(persisted_times, (20, 30));
        let rows = store.observe_selected_archive(&selection).unwrap();
        assert_eq!(rows.authority_head.event_sequence, 1);
        assert_eq!(rows.authority_head.event_hash, hex::encode(hash));
        assert_eq!(rows.messages, vec![AcceptanceArchiveMessage {
            event_id: "event-public".into(),
            message_id: "message-public".into(),
            event_sequence: 1,
            event_hash: hex::encode(hash),
            committed_at_unix_ms: 20,
            sender_ptid: "ptid:alice".into(),
            sender_device_id: "alice-device".into(),
            original_plaintext_sha256: hex::encode(Sha256::digest(b"hello")),
            edited_text_sha256: None,
            edited_at_unix_ms: None,
            reply_to_message_id: None,
            thread_root_message_id: None,
            retracted: false,
            hidden_for_actor: false,
        }]);
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_preserves_original_edited_reply_and_authority_identity() {
        let (store, selection) = archive_observer_fixture(false);
        let rows = store.observe_selected_archive(&selection).unwrap();
        let reply = &rows.messages[1];
        assert_eq!(rows.authority_head.event_sequence, 4);
        assert_eq!(rows.authority_head.event_hash, hex::encode([7; 32]));
        assert_eq!(reply.event_id, "reply-event");
        assert_eq!(reply.message_id, "reply-message");
        assert_eq!(reply.event_sequence, 3);
        assert_eq!(reply.event_hash, hex::encode([6; 32]));
        assert_eq!(reply.committed_at_unix_ms, 2_000);
        assert_eq!(reply.sender_ptid, rows.messages[0].sender_ptid);
        assert_eq!(reply.sender_device_id, rows.messages[0].sender_device_id);
        assert!(!reply.sender_ptid.is_empty());
        assert!(!reply.sender_device_id.is_empty());
        assert_eq!(reply.original_plaintext_sha256, hex::encode(Sha256::digest(b"reply-original-only body")));
        assert_eq!(reply.edited_text_sha256, Some(hex::encode(Sha256::digest(b"edited-only body"))));
        assert_eq!(reply.edited_at_unix_ms, Some(3_000));
        assert_eq!(reply.reply_to_message_id.as_deref(), Some("original-message"));
        assert_eq!(reply.thread_root_message_id.as_deref(), Some("original-message"));
        assert_eq!(rows.messages[0].edited_text_sha256, None);
        let json = serde_json::to_string(&rows).unwrap();
        assert!(!json.contains("edited-only body"));
        assert!(!json.contains("reply-original-only body"));
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_falsifies_persisted_field_loss() {
        for mutation in [
            "UPDATE messaging_messages SET sender_ptid = 'foreign-actor' WHERE message_id = 'reply-message'",
            "UPDATE messaging_messages SET sender_device_id = 'foreign-device' WHERE message_id = 'reply-message'",
            "UPDATE messaging_messages SET edited_text = NULL, edited_at_unix_ms = NULL WHERE message_id = 'reply-message'",
            "UPDATE messaging_messages SET reply_to_message_id = '' WHERE message_id = 'reply-message'",
            "UPDATE messaging_messages SET thread_root_message_id = '' WHERE message_id = 'reply-message'",
            "UPDATE messaging_messages SET plaintext = 'edited-only body' WHERE message_id = 'reply-message'",
            "UPDATE messaging_authority_events SET committed_at_unix_ms = 0 WHERE event_id = 'reply-event'",
            "UPDATE messaging_authority_events SET committed_at_unix_ms = -1 WHERE event_id = 'reply-event'",
            "UPDATE messaging_authority_events SET event_hash = zeroblob(32) WHERE event_id = 'reply-event'",
            "UPDATE messaging_authority_heads SET event_hash = zeroblob(32)",
            "UPDATE messaging_messages SET committed_at_unix_ms = 2001 WHERE message_id = 'reply-message'",
            "DELETE FROM messaging_authority_events WHERE event_id = 'reply-event'",
            "DELETE FROM messaging_messages WHERE message_id = 'reply-message'",
        ] {
            let (store, selection) = archive_observer_fixture(false);
            let before = store.observe_selected_archive(&selection).unwrap();
            store.execute_storage_test_sql(mutation).unwrap();
            assert_ne!(store.observe_selected_archive(&selection), Ok(before), "{mutation}");
        }
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_is_bounded_and_never_substitutes_a_missing_selection() {
        let (store, mut selection) = archive_observer_fixture(false);
        selection.message_ids = vec!["missing-message".into()];
        assert!(store.observe_selected_archive(&selection).is_err());
        selection.message_ids = vec!["reply-message".into(); 17];
        assert!(store.observe_selected_archive(&selection).is_err());
        selection.message_ids = vec!["reply-message".into(); 2];
        assert!(store.observe_selected_archive(&selection).is_err());
        selection.message_ids = vec!["x".repeat(513)];
        assert!(store.observe_selected_archive(&selection).is_err());
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_reads_after_mandatory_reconciliation_not_the_archive_input() {
        let (store, selection) = archive_observer_fixture(true);
        let rows = store.observe_selected_archive(&selection).unwrap();
        let reply = &rows.messages[1];
        assert!(reply.retracted);
        assert_eq!(reply.original_plaintext_sha256, hex::encode(Sha256::digest(b"")));
        assert_eq!(reply.edited_text_sha256, None);
        assert_eq!(reply.edited_at_unix_ms, None);
        assert_eq!(reply.event_hash, hex::encode([6; 32]));
        assert_eq!(rows.authority_head.event_hash, hex::encode([7; 32]));
    }

    #[test]
    fn fresh_install_identity_recovery_rebinds_the_session_device() {
        let store = store();
        let pending =
            generate_fresh_device_identity_for_device("ptid:alice", "session-device", [3; 32], 1)
                .unwrap();
        DeviceEnrollmentRepository::install_fresh_device_identity(&store, &pending).unwrap();
        store
            .save_mls_actor_identity("ptid:alice", "session-device", b"temporary")
            .unwrap();

        let recovered = replacement_identity(&pending);
        let mut archive = recovered_archive();
        archive.trust.push(messaging_core::recovery::RecoveryTrustRecord {
            peer_ptid: "ptid:bob".into(),
            fingerprint: "11".repeat(32),
            verified_at_unix_ms: 1_000,
        });
        store.replace_fresh_install_identity(&recovered, &archive, &Default::default(), None).unwrap();

        assert_eq!(
            DeviceEnrollmentRepository::pending_device_enrollment(&store)
                .unwrap()
                .unwrap(),
            recovered.enrollment
        );
        assert!(store.load_mls_actor_identity().unwrap().is_none());
        let restored = store.with_transaction(|tx| {
            messaging_core::recovery::sqlite::snapshot(tx, &archive.ptid, &archive.actor_identity_seed, 4)
        }).unwrap();
        assert_eq!(restored.trust, archive.trust);
        assert_eq!(
            store.device_signing_seed().unwrap().unwrap().0.as_slice(),
            pending.device_signing_seed.as_slice(),
        );
    }

    #[test]
    fn fresh_install_identity_recovery_rolls_back_if_history_cannot_be_staged() {
        let store = store();
        let pending =
            generate_fresh_device_identity_for_device("ptid:alice", "session-device", [3; 32], 1)
                .unwrap();
        DeviceEnrollmentRepository::install_fresh_device_identity(&store, &pending).unwrap();
        store.save_mls_actor_identity("ptid:alice", "session-device", b"temporary").unwrap();
        let mut archive = recovered_archive();
        archive.trust.push(messaging_core::recovery::RecoveryTrustRecord {
            peer_ptid: "ptid:bob".into(),
            fingerprint: String::new(),
            verified_at_unix_ms: 1_000,
        });
        assert!(store.replace_fresh_install_identity(
            &replacement_identity(&pending), &archive, &Default::default(), None,
        ).is_err());
        assert_eq!(store.pending_device_enrollment().unwrap(), Some(pending.enrollment));
        assert!(store.load_mls_actor_identity().unwrap().is_some());
    }

    #[test]
    fn fresh_install_identity_recovery_refuses_nonempty_message_state() {
        let store = store();
        let pending =
            generate_fresh_device_identity_for_device("ptid:alice", "session-device", [3; 32], 1)
                .unwrap();
        DeviceEnrollmentRepository::install_fresh_device_identity(&store, &pending).unwrap();
        seed_group_conversation(&store);
        let recovered = replacement_identity(&pending);

        let error = store
            .replace_fresh_install_identity(&recovered, &recovered_archive(), &Default::default(), None)
            .unwrap_err();
        assert!(error.contains("refuses non-empty local data"));
        assert_eq!(
            DeviceEnrollmentRepository::pending_device_enrollment(&store)
                .unwrap()
                .unwrap(),
            pending.enrollment
        );
    }

    #[test]
    fn wire_version_failure_terminalizes_draft_and_stops_drain() {
        let store = store();
        let draft = PendingMessageDraft {
            conversation_id: "conversation-1".to_string(),
            conversation_kind: 1,
            command_kind: ConversationCommandKind::SendMessage as i32,
            message_id: "message-wire".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            plaintext: "blocked by peer version".to_string(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 100,
        };
        store
            .connection
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO messaging_messages(
                    conversation_id, conversation_kind, command_kind, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    reply_to_message_id, thread_root_message_id, delivery_state,
                    attempt_count, next_attempt_at_unix_ms, last_error_code,
                    created_at_unix_ms
                 ) VALUES ('conversation-1', 1, 1, 'message-wire',
                    'ptid:alice', 'alice-device', 'blocked', '', '', 'draft',
                    0, 0, '', 100)",
                [],
            )
            .unwrap();

        assert!(store.next_due_message_draft(10).unwrap().is_some());
        store
            .terminalize_message_draft(
                &draft,
                messaging_core::outbox::UNSUPPORTED_WIRE_VERSION_CODE,
            )
            .unwrap();

        // A terminal draft is never due again, however far in the future.
        assert!(store.next_due_message_draft(10_000_000).unwrap().is_none());
        let (state, code): (String, String) = store
            .connection
            .lock()
            .unwrap()
            .query_row(
                "SELECT delivery_state, last_error_code FROM messaging_messages
                 WHERE message_id = 'message-wire'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(state, "failed");
        assert_eq!(code, messaging_core::outbox::UNSUPPORTED_WIRE_VERSION_CODE);
    }

    #[test]
    fn attachment_backed_forward_draft_preserves_kind_and_completed_upload_metadata() {
        let store = store();
        let draft = PendingMessageDraft {
            conversation_id: "conversation-1".to_string(),
            conversation_kind: 1,
            command_kind: ConversationCommandKind::ForwardMessage as i32,
            message_id: "message-attachment".to_string(),
            sender_ptid: "ptid:alice".to_string(),
            sender_device_id: "alice-device".to_string(),
            plaintext: "attachment".to_string(),
            reply_to_message_id: String::new(),
            thread_root_message_id: String::new(),
            attachments: Vec::new(),
            attempt_count: 0,
            created_at_unix_ms: 10,
        };
        let upload = PendingAttachmentUpload {
            transfer: attachment_upload_transfer(),
            filename: "proof.txt".to_string(),
            mime_type: "text/plain".to_string(),
            plaintext_sha256: vec![7; 32],
            content_kind: AttachmentContentKind::File as i32,
            duration_ms: 0,
            voice_note: None,
        };
        let source_stage = messaging_core::proto::chat::AttachmentSourceStageRecord {
            stage_id: ulid::Ulid::new().to_string(),
            conversation_id: draft.conversation_id.clone(),
            filename: upload.filename.clone(),
            mime_type: upload.mime_type.clone(),
            plaintext_size: upload.transfer.plaintext_size,
            plaintext_sha256: upload.plaintext_sha256.clone(),
            content_kind: upload.content_kind,
            duration_ms: 0,
            voice_note: None,
        };
        store.save_attachment_source_stage(&upload.transfer.source_local_ref, &source_stage).unwrap();
        store
            .create_message_draft_with_uploads(&draft, &[upload.clone()])
            .unwrap();
        assert!(store.attachment_source_stage(&source_stage.stage_id).unwrap().is_none());
        let adopted = store.adopted_composer_message(&draft.conversation_id, &draft.message_id)
            .unwrap().expect("adoption recovers before upload completion");
        assert_eq!(adopted.attachment_ids, vec![upload.transfer.attachment_id.clone()]);
        assert_eq!(adopted.plaintext, draft.plaintext);
        assert!(store.attachment_source_message("other-conversation", &upload.transfer.source_local_ref)
            .unwrap().is_none());
        assert_eq!(
            store.next_due_attachment_upload(10).unwrap().as_deref(),
            Some("attachment-1")
        );
        assert!(store.next_due_message_draft(10).unwrap().is_none());
        assert!(store
            .conversation_message_projections("conversation-1")
            .unwrap()
            .is_empty());
        assert_summary_matches_history(&store, "ptid:bob");
        assert_eq!(
            store
                .conversation_summary("conversation-1", "ptid:bob")
                .unwrap()
                .unread_count,
            0
        );

        let descriptor = attachment_descriptor();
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
        let commitment = upload_commitment_fields(
            "conversation-1",
            "message-attachment",
            "attachment-1",
            "station-authority",
            &upload_spec,
        );
        store
            .update_attachment_transfer_prepared(
                "attachment-1",
                &commitment,
                "/tmp/mobile-attachment-upload.part",
                11,
            )
            .unwrap();
        store
            .update_attachment_transfer_progress(
                "attachment-1",
                AttachmentTransferState::Transferring as i32,
                "upload-1",
                1,
                &[1],
                0,
                0,
                0,
                12,
            )
            .unwrap();
        let transferring = store.attachment_transfer("attachment-1").unwrap().unwrap();
        let mut invalid_descriptor = descriptor.clone();
        invalid_descriptor.media_type = "text/plain".to_string();
        assert!(store
            .complete_attachment_upload(&transferring, &invalid_descriptor, 13)
            .is_err());
        assert_eq!(
            store.attachment_transfer("attachment-1").unwrap().unwrap(),
            transferring
        );
        assert!(store.next_due_message_draft(13).unwrap().is_none());
        let completion = store.complete_attachment_upload(&transferring, &descriptor, 13);
        completion.unwrap();

        assert_eq!(store.next_attachment_retry_at().unwrap(), None);
        let completed_draft = store
            .conversation_message_projections("conversation-1")
            .unwrap();
        assert_eq!(completed_draft.len(), 1);
        assert_eq!(completed_draft[0].state, "draft");
        assert_eq!(completed_draft[0].attachments, vec![attachment_metadata()]);
        assert_summary_matches_history(&store, "ptid:bob");
        assert_eq!(
            store
                .conversation_summary("conversation-1", "ptid:bob")
                .unwrap()
                .unread_count,
            1
        );
        let ready = store.next_due_message_draft(13).unwrap().unwrap();
        assert_eq!(
            ready.command_kind,
            ConversationCommandKind::ForwardMessage as i32
        );
        assert_eq!(ready.attachments, vec![attachment_metadata()]);
        assert_eq!(ready.attachments[0].mime_type, "text/plain");
        assert_eq!(
            ready.attachments[0].object.as_ref().unwrap().media_type,
            "application/octet-stream"
        );
        store
            .validate_sender_attachments_ready(
                &ready.conversation_id,
                &ready.message_id,
                &ready.attachments,
            )
            .unwrap();
        assert_eq!(ready.attachments[0].mime_type, "text/plain");
        assert_eq!(
            ready.attachments[0].object.as_ref().unwrap().media_type,
            "application/octet-stream"
        );
        let private_content =
            encode_message_private_content(&ready.plaintext, &ready.attachments).unwrap();
        store
            .with_transaction(|transaction| {
                persist_pending_sender(
                    transaction,
                    b"attachment-command",
                    &PendingSenderProjection {
                        command_id: "attachment-command",
                        conversation_id: &ready.conversation_id,
                        conversation_kind: ready.conversation_kind,
                        message_id: &ready.message_id,
                        sender_ptid: &ready.sender_ptid,
                        sender_device_id: &ready.sender_device_id,
                        plaintext: &ready.plaintext,
                        reply_to_message_id: &ready.reply_to_message_id,
                        thread_root_message_id: &ready.thread_root_message_id,
                        attachments: &ready.attachments,
                        private_content: &private_content,
                        delivery_plan_sha256: &[9; 32],
                        created_at_unix_ms: ready.created_at_unix_ms,
                        required_device_count: 0,
                    },
                )
            })
            .unwrap();
        assert_eq!(
            store
                .attachment_availability_state("attachment-1")
                .unwrap()
                .as_deref(),
            Some("local")
        );
        let source = store
            .completed_sender_attachment_source("attachment-1")
            .unwrap()
            .unwrap();
        assert!(store
            .owns_attachment_source(&source.source_local_ref)
            .unwrap());
        assert!(store
            .connection
            .lock()
            .unwrap()
            .query_row(
                "SELECT NOT EXISTS(
                    SELECT 1 FROM messaging_attachment_drafts
                    WHERE message_id = 'message-attachment'
                 )",
                [],
                |row| row.get::<_, bool>(0),
            )
            .unwrap());

        store
            .promote_completed_upload_cache(&source, "/tmp/mobile-attachment-cache")
            .unwrap();
        assert!(store
            .clear_completed_attachment_source(&source, "/tmp/mobile-attachment-cache")
            .is_err());
        {
            let connection = store.connection.lock().unwrap();
            // Simulate authority promotion of the same draft row.
            connection
                .execute(
                    "UPDATE messaging_messages
                     SET event_id = 'event-attachment', event_sequence = 1,
                         committed_at_unix_ms = 14, delivery_state = 'accepted'
                     WHERE conversation_id = 'conversation-1'
                       AND message_id = 'message-attachment'",
                    [],
                )
                .unwrap();
        }
        assert_eq!(
            store.completed_attachment_sources().unwrap(),
            vec![CompletedSenderAttachmentSource {
                local_cache_path: Some("/tmp/mobile-attachment-cache".to_string()),
                ..source.clone()
            }]
        );
        store
            .clear_completed_attachment_source(&source, "/tmp/mobile-attachment-cache")
            .unwrap();
        assert!(!store
            .owns_attachment_source(&source.source_local_ref)
            .unwrap());

        let download = AttachmentTransferRecord {
            direction: 2,
            state: AttachmentTransferState::Queued as i32,
            upload_id: String::new(),
            generation: 0,
            descriptor_sha256: vec![0; 32],
            completed_chunk_bitmap: vec![0],
            source_local_ref: String::new(),
            partial_local_ref: "/tmp/mobile-attachment-redownload.part".to_string(),
            attempt_count: 0,
            next_attempt_at_unix_ms: 20,
            last_error_code: 0,
            updated_at_unix_ms: 20,
            ..attachment_upload_transfer()
        };
        store
            .replace_completed_upload_with_download(&download)
            .unwrap();
        assert_eq!(
            store.attachment_transfer("attachment-1").unwrap(),
            Some(download)
        );
        assert_eq!(store.next_attachment_retry_at().unwrap(), Some(20));
    }

    #[test]
    fn malformed_attachment_checkpoint_can_be_terminalized() {
        let store = store();
        let transfer = attachment_upload_transfer();
        assert!(store.create_attachment_transfer(&transfer).unwrap());
        store
            .connection
            .lock()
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
                messaging_core::proto::chat::AttachmentTransferErrorCode::IntegrityFailed as i32,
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
            messaging_core::proto::chat::AttachmentTransferErrorCode::IntegrityFailed as i32
        );
    }

    #[test]
    fn received_attachment_remains_remote_until_verified_download_completion() {
        let store = store();
        let mut metadata = attachment_metadata();
        metadata.filename = "voice.webm".to_string();
        metadata.mime_type = "audio/webm".to_string();
        metadata.content_kind = AttachmentContentKind::VoiceNote as i32;
        metadata.duration_ms = 1_250;
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_conversations(
                        conversation_id, authority_station_id, federation_id,
                        kind, name, owner_ptid,
                        membership_epoch, mls_epoch, active, updated_at_unix_ms
                     ) VALUES (
                        'conversation-1', 'station-authority', 'federation-1',
                        1, '', 'ptid:alice',
                        1, 0, 1, 10
                     )",
                    [],
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext, delivery_state,
                        committed_at_unix_ms, created_at_unix_ms
                     ) VALUES (
                        'conversation-1', 'event-1', 1, 'message-attachment',
                        'ptid:bob', 'bob-device', '', 'consumed', 10, 10
                     )",
                    [],
                )
                .unwrap();
            persist_received_message_attachments(
                &connection,
                "message-attachment",
                std::slice::from_ref(&metadata),
            )
            .unwrap();
        }
        assert_eq!(
            store
                .attachment_availability_state("attachment-1")
                .unwrap()
                .as_deref(),
            Some("remote")
        );
        let descriptor = metadata.object.as_ref().unwrap();
        let mut download = attachment_upload_transfer();
        download.direction = 2;
        download.source_local_ref.clear();
        download.partial_local_ref = "/tmp/mobile-attachment-download.part".to_string();
        store.create_attachment_transfer(&download).unwrap();
        assert_eq!(
            store.next_due_attachment_download(10).unwrap().as_deref(),
            Some("attachment-1")
        );
        let descriptor_hash: [u8; 32] = Sha256::digest(descriptor.encode_to_vec()).into();
        store
            .update_attachment_transfer_prepared(
                "attachment-1",
                &descriptor_hash,
                &download.partial_local_ref,
                11,
            )
            .unwrap();
        store
            .update_attachment_transfer_progress(
                "attachment-1",
                AttachmentTransferState::Transferring as i32,
                "",
                0,
                &[1],
                0,
                0,
                0,
                12,
            )
            .unwrap();
        let transferring = store.attachment_transfer("attachment-1").unwrap().unwrap();
        store
            .complete_attachment_download(
                &transferring,
                descriptor,
                "/tmp/mobile-attachment-cache",
                13,
            )
            .unwrap();
        assert_eq!(
            store
                .attachment_availability_state("attachment-1")
                .unwrap()
                .as_deref(),
            Some("local")
        );
        let projection = store
            .attachment_download_projection("attachment-1")
            .unwrap()
            .unwrap();
        assert_eq!(
            projection.local_cache_path.as_deref(),
            Some("/tmp/mobile-attachment-cache")
        );
        assert_eq!(
            projection.metadata.content_kind,
            AttachmentContentKind::VoiceNote as i32
        );
        assert_eq!(projection.metadata.duration_ms, 1_250);
    }

    #[test]
    fn sqlcipher_store_reopens_only_with_the_original_key() {
        let path = std::env::temp_dir().join(format!(
            "peers-mobile-messaging-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let key = [11u8; 32];
        MobileMessagingStore::open(&path, &key)
            .unwrap()
            .validate_integrity()
            .unwrap();
        MobileMessagingStore::open(&path, &key)
            .unwrap()
            .validate_integrity()
            .unwrap();
        assert!(MobileMessagingStore::open(&path, &[12u8; 32]).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn retention_prunes_only_durable_old_projection_and_advances_verified_floor() {
        let store = MobileMessagingStore::in_memory().unwrap();
        let scope = ChatStorageScope {
            station_peer_id: "station-five".to_string(),
            actor_ptid: "ptid:alice".to_string(),
            device_id: "alice-device".to_string(),
        };
        let now = 40 * 24 * 60 * 60 * 1_000_i64;
        let connection = store.connection.lock().unwrap();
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
                    "INSERT INTO messaging_messages(
                        conversation_id, event_id, event_sequence, message_id,
                        sender_ptid, sender_device_id, plaintext,
                        delivery_state, committed_at_unix_ms, created_at_unix_ms
                     ) VALUES('conversation-1', ?1, ?2, ?3,
                              'ptid:bob', 'bob-device', ?3, 'consumed', ?4, ?4)",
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
        let connection = store.connection.lock().unwrap();
        let old_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_messages
                 WHERE conversation_id = 'conversation-1' AND message_id = 'message-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let recent_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_messages
                 WHERE conversation_id = 'conversation-1'
                   AND message_id IN ('message-2', 'message-3')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let terminal_transfer_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM messaging_attachment_transfers
                 WHERE attachment_id = 'attachment-terminal'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        drop(connection);
        assert_eq!(old_count, 0);
        assert_eq!(recent_count, 2);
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
    }
}
