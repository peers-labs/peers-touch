//! Portable recovery history for the common Native SQLCipher schema.

use super::{
    validate_archive, MessagingRecoveryArchive, RecoveryAttachmentMetadata, RecoveryAuthorityHead,
    RecoveryConversationProjection, RecoveryMessageProjection, RecoveryMessageRedactionTombstone,
    RecoveryReconciliation, RecoveryRetentionFloor, RecoveryTrustRecord,
};
use crate::proto::chat::{
    AttachmentPlaintextMetadata, ConversationKind, ConversationScopeKind,
    EncryptedObjectDescriptor, VoiceNoteMetadata,
};
use prost::Message;
use rusqlite::{params, types::Type, OptionalExtension, Transaction};
use secure_content_core::recovery::RecoveryMaster;
use std::collections::BTreeMap;
use zeroize::Zeroizing;

use super::commit::{PendingRevision, RestoredRecoveryMaster, RevisionScope};

pub fn stage_restored_master(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
    material: &RestoredRecoveryMaster,
) -> Result<(), String> {
    transaction.execute(
        "INSERT INTO messaging_restored_recovery_master (
           station_peer_id, actor_ptid, device_id, revision_id, recovery_epoch, recovery_master, publication_bound
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![scope.station_peer_id, scope.actor_ptid, scope.device_id, material.revision_id,
            material.epoch, material.master.as_bytes().as_slice(), material.publication_bound],
    ).map(|_| ()).map_err(|error| error.to_string())
}

// The destination writes idempotently. A crash between its commit and this
// transaction's commit retries the same encrypted material on next activation.
pub fn handoff_restored_master(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
    install: impl FnOnce(&RestoredRecoveryMaster) -> Result<(), String>,
) -> Result<(), String> {
    let material = transaction.query_row(
        "SELECT revision_id, recovery_epoch, recovery_master, publication_bound
         FROM messaging_restored_recovery_master WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3",
        params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
        |row| {
            let master = Zeroizing::new(row.get::<_, [u8; 32]>(2)?);
            Ok(RestoredRecoveryMaster {
                revision_id: row.get(0)?,
                epoch: row.get(1)?,
                master: RecoveryMaster::from_bytes(*master),
                publication_bound: row.get(3)?,
            })
        },
    ).optional().map_err(|error| error.to_string())?;
    if let Some(material) = material {
        install(&material)?;
        transaction.execute(
            "DELETE FROM messaging_restored_recovery_master WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
        ).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn pending_revision(
    connection: &Transaction<'_>,
    scope: RevisionScope<'_>,
) -> Result<Option<PendingRevision>, String> {
    let row = connection
        .query_row(
            "SELECT revision_id, request_bytes, recovery_master FROM messaging_pending_recovery_revision
             WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?, row.get::<_, [u8; 32]>(2)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    row.map(|(revision_id, bytes, master)| {
        let master = Zeroizing::new(master);
        let pending = PendingRevision::decode(bytes, RecoveryMaster::from_bytes(*master))?;
        if pending.revision_id() != revision_id {
            return Err("pending recovery revision identity mismatch".into());
        }
        Ok(pending)
    })
    .transpose()
}

pub struct PendingRevisionStatus {
    pub revision_id: String,
    pub epoch: u64,
    pub receipt_verified: bool,
}

pub fn pending_revision_status(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
) -> Result<Option<PendingRevisionStatus>, String> {
    transaction
        .query_row(
            "SELECT revision_id, recovery_epoch, receipt_verified
             FROM messaging_pending_recovery_revision
             WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id],
            |row| {
                Ok(PendingRevisionStatus {
                    revision_id: row.get(0)?,
                    epoch: row.get(1)?,
                    receipt_verified: row.get(2)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())
}

pub fn confirm_revision_receipt(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
    pending: &PendingRevision,
    receipt: &crate::proto::recovery::StoreRecoveryRevisionResponse,
) -> Result<bool, String> {
    pending.verify_receipt(receipt)?;
    transaction
        .execute(
            "UPDATE messaging_pending_recovery_revision SET receipt_verified = 1
             WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3 AND revision_id = ?4",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id, pending.revision_id()],
        )
        .map(|changed| changed == 1)
        .map_err(|error| error.to_string())
}

/// The first pending revision wins. New content cannot overwrite an operation
/// whose outcome is still unknown.
pub fn reserve_revision(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
    pending: &PendingRevision,
) -> Result<bool, String> {
    transaction
        .execute(
            "INSERT INTO messaging_pending_recovery_revision(
                station_peer_id, actor_ptid, device_id, revision_id, request_bytes, recovery_master,
                recovery_epoch
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(station_peer_id, actor_ptid, device_id) DO NOTHING",
            params![
                scope.station_peer_id,
                scope.actor_ptid,
                scope.device_id,
                pending.revision_id(),
                pending.bytes(),
                pending.master().as_bytes().as_slice(),
                pending.epoch()
            ],
        )
        .map(|changed| changed == 1)
        .map_err(|error| error.to_string())
}

pub fn finish_revision(
    transaction: &Transaction<'_>,
    scope: RevisionScope<'_>,
    revision_id: &str,
) -> Result<(), String> {
    transaction
        .execute(
            "DELETE FROM messaging_pending_recovery_revision
             WHERE station_peer_id = ?1 AND actor_ptid = ?2 AND device_id = ?3 AND revision_id = ?4",
            params![scope.station_peer_id, scope.actor_ptid, scope.device_id, revision_id],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

// Both history and its attachment references must be restricted to the same
// authority-backed, non-hidden rows and never cross a local retention floor.
const RECOVERABLE_MESSAGES: &str = "WITH recoverable_messages AS (
    SELECT message.*, authority.event_hash
    FROM messaging_messages message
    JOIN messaging_authority_events authority
      ON authority.conversation_id = message.conversation_id
     AND authority.event_id = message.event_id
     AND authority.event_sequence = message.event_sequence
    JOIN messaging_conversations conversation
      ON conversation.conversation_id = message.conversation_id
     AND conversation.authority_station_id <> ''
    JOIN messaging_authority_heads head ON head.conversation_id = message.conversation_id
    WHERE message.hidden_for_actor = 0
      AND NOT EXISTS (
          SELECT 1 FROM message_redaction_tombstones later
          WHERE later.conversation_id = message.conversation_id
            AND later.message_id = message.message_id
            AND later.authority_sequence > head.event_sequence
      )
      AND message.event_sequence > COALESCE((
          SELECT MAX(floor.pruned_through_sequence)
          FROM chat_retention_floor floor
          WHERE floor.conversation_id = message.conversation_id
      ), 0)
)";

/// Read one consistent view of the authority-backed, recoverable history.
pub fn snapshot(
    connection: &Transaction<'_>,
    ptid: &str,
    actor_identity_seed: &[u8; 32],
    actor_profile_version: u64,
) -> Result<MessagingRecoveryArchive, String> {
    if ptid.trim().is_empty() || actor_profile_version == 0 {
        return Err("messaging recovery export requires PTID and profile version".to_string());
    }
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
        let scope_kind = if row.3 == ConversationKind::Direct as i32 && row.2.trim().is_empty() {
            ConversationScopeKind::Local as i32
        } else {
            ConversationScopeKind::Federation as i32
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
        .prepare(&format!(
            "{RECOVERABLE_MESSAGES}
             SELECT conversation_id, event_id, event_sequence, event_hash,
                    message_id, sender_ptid, sender_device_id, plaintext,
                    committed_at_unix_ms, retracted,
                    NULLIF(reply_to_message_id, ''),
                    NULLIF(thread_root_message_id, ''),
                    edited_text, edited_at_unix_ms
             FROM recoverable_messages
             ORDER BY conversation_id, event_sequence, event_id"
        ))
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
                reply_to_message_id: row.get(10)?,
                thread_root_message_id: row.get(11)?,
                edited_text: row.get(12)?,
                edited_at_unix_ms: row.get(13)?,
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
            "SELECT tombstone.conversation_id, tombstone.message_id, tombstone.kind,
                    tombstone.authority_sequence, tombstone.authority_event_hash,
                    tombstone.applied_at_unix_ms
             FROM message_redaction_tombstones tombstone
             JOIN messaging_authority_heads head ON head.conversation_id = tombstone.conversation_id
             JOIN messaging_conversations conversation ON conversation.conversation_id = tombstone.conversation_id
             WHERE conversation.authority_station_id <> ''
               AND tombstone.authority_sequence <= head.event_sequence
             ORDER BY tombstone.conversation_id, tombstone.authority_sequence,
                      tombstone.message_id, tombstone.kind",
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
        .prepare(&format!(
            "{RECOVERABLE_MESSAGES}
             SELECT message_id, attachment_id, filename, mime_type,
                    plaintext_size, plaintext_sha256, object_key, base_nonce,
                    content_kind, duration_ms, descriptor_bytes, voice_note_bytes
             FROM messaging_attachment_projections
             WHERE message_id IN (
                 SELECT message_id FROM recoverable_messages
                 WHERE retracted = 0 AND moderated = 0
             )
             ORDER BY message_id, attachment_id"
        ))
        .map_err(|error| error.to_string())?;
    let attachments = attachment_statement
        .query_map([], |row| {
            let object = decode_blob::<EncryptedObjectDescriptor>(10, &row.get::<_, Vec<u8>>(10)?)?;
            let voice_note_bytes: Vec<u8> = row.get(11)?;
            let voice_note = if voice_note_bytes.is_empty() {
                None
            } else {
                Some(decode_blob::<VoiceNoteMetadata>(11, &voice_note_bytes)?)
            };
            let attachment_id = row.get::<_, String>(1)?;
            let metadata = AttachmentPlaintextMetadata {
                attachment_id: attachment_id.clone(),
                filename: row.get(2)?,
                mime_type: row.get(3)?,
                plaintext_size: row.get::<_, i64>(4)?.try_into().map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(4, Type::Integer, Box::new(error))
                })?,
                plaintext_sha256: row.get(5)?,
                object_key: row.get(6)?,
                base_nonce: row.get(7)?,
                object: Some(object),
                content_kind: row.get(8)?,
                duration_ms: row.get::<_, i64>(9)?.try_into().map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(9, Type::Integer, Box::new(error))
                })?,
                voice_note,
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

fn decode_blob<M: Message + Default>(column: usize, bytes: &[u8]) -> rusqlite::Result<M> {
    M::decode(bytes).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(column, Type::Blob, Box::new(error))
    })
}

/// Populate history in a caller-owned transaction on an empty recovery target.
/// Device enrollment and any existing live crypto state are owned by the host.
pub fn stage_history(
    transaction: &Transaction<'_>,
    archive: &MessagingRecoveryArchive,
) -> Result<(), String> {
    validate_archive(archive)?;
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
                "INSERT INTO messaging_messages(
                    conversation_id, event_id, event_sequence, message_id,
                    sender_ptid, sender_device_id, plaintext,
                    delivery_state, committed_at_unix_ms, created_at_unix_ms,
                    reply_to_message_id, thread_root_message_id,
                    edited_text, edited_at_unix_ms, retracted
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'restored', ?8, ?8,
                           COALESCE(?9, ''), COALESCE(?10, ''),
                           ?11, ?12, ?13)",
                params![
                    message.conversation_id,
                    message.event_id,
                    message.event_sequence,
                    message.message_id,
                    message.sender_ptid,
                    message.sender_device_id,
                    message.plaintext,
                    message.committed_at_unix_ms,
                    message.reply_to_message_id,
                    message.thread_root_message_id,
                    message.edited_text,
                    message.edited_at_unix_ms,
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
                    voice_note_bytes,
                    availability_state, local_cache_path
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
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
                    metadata
                        .voice_note
                        .as_ref()
                        .map(Message::encode_to_vec)
                        .unwrap_or_default(),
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
                    search_core::build_index_text(
                        message.edited_text.as_deref().unwrap_or(&message.plaintext),
                    ),
                    search_core::build_index_text(&attachment_filenames)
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
    Ok(())
}

pub fn bind_restored_retention_floors(
    transaction: &Transaction<'_>,
    actor_ptid: &str,
    device_id: &str,
) -> Result<(), String> {
    if actor_ptid.is_empty() || device_id.is_empty() {
        return Err("messaging recovery retention scope is incomplete".into());
    }
    transaction
        .execute(
            "UPDATE chat_retention_floor SET device_id = ?2
             WHERE actor_ptid = ?1 AND device_id = ''",
            params![actor_ptid, device_id],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Apply verified post-backup redactions before restored history can be rendered.
pub fn apply_reconciliation(
    transaction: &Transaction<'_>,
    reconciliation: &RecoveryReconciliation,
) -> Result<(), String> {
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
                "messaging recovery reconciliation redaction is outside replay range".to_string(),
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
                "UPDATE messaging_messages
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
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codec::private_content::test_attachment_metadata;
    use crate::proto::chat::{AttachmentContentKind, MemberRole};
    use crate::proto::recovery::{RecoveryHead, StoreRecoveryRevisionResponse};
    use crate::store::MESSAGING_SCHEMA_SQL;
    use rusqlite::Connection;

    #[test]
    fn restored_master_handoff_retries_without_crossing_endpoint_scope() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let scope = RevisionScope {
            station_peer_id: "home",
            actor_ptid: "ptid:alice",
            device_id: "device-a",
        };
        let material = RestoredRecoveryMaster {
            revision_id: "revision-a".into(),
            epoch: 5,
            master: RecoveryMaster::from_bytes([9; 32]),
            publication_bound: true,
        };
        let tx = db.transaction().unwrap();
        stage_restored_master(&tx, scope, &material).unwrap();
        tx.commit().unwrap();
        let tx = db.transaction().unwrap();
        for other in [
            RevisionScope {
                station_peer_id: "other",
                ..scope
            },
            RevisionScope {
                actor_ptid: "ptid:bob",
                ..scope
            },
            RevisionScope {
                device_id: "device-b",
                ..scope
            },
        ] {
            handoff_restored_master(&tx, other, |_| {
                panic!("mismatched scope received recovery material")
            })
            .unwrap();
        }
        assert!(
            handoff_restored_master(&tx, scope, |_| Err("keyring unavailable".into())).is_err()
        );
        tx.rollback().unwrap();
        let tx = db.transaction().unwrap();
        handoff_restored_master(&tx, scope, |recovered| {
            assert_eq!(recovered.publication_revision(), Some("revision-a"));
            assert_eq!(recovered.epoch, 5);
            assert_eq!(recovered.master.as_bytes(), &[9; 32]);
            Ok(())
        })
        .unwrap();
        tx.commit().unwrap();
        let tx = db.transaction().unwrap();
        handoff_restored_master(&tx, scope, |_| panic!("completed handoff was retained")).unwrap();
    }

    fn archive() -> MessagingRecoveryArchive {
        let conversation_id = "conversation-1".to_string();
        let actor = "ptid:alice".to_string();
        let mut voice = test_attachment_metadata("voice");
        voice.mime_type = "audio/webm".into();
        voice.content_kind = AttachmentContentKind::VoiceNote as i32;
        voice.duration_ms = 1250;
        voice.voice_note = Some(VoiceNoteMetadata {
            codec: "opus".into(),
            duration_ms: 1250,
            waveform: vec![3, 20, 7],
            ..Default::default()
        });
        MessagingRecoveryArchive {
            ptid: actor.clone(),
            actor_identity_seed: [7; 32],
            actor_profile_version: 2,
            conversations: vec![RecoveryConversationProjection {
                conversation_id: conversation_id.clone(),
                authority_station_id: "station-1".into(),
                federation_id: "federation-1".into(),
                scope_kind: ConversationScopeKind::Federation as i32,
                kind: ConversationKind::Group as i32,
                name: "Recovery proof".into(),
                description: String::new(),
                avatar_object_id: String::new(),
                owner_ptid: actor.clone(),
                member_ptids: vec![actor.clone(), "ptid:bob".into()],
                member_roles: BTreeMap::from([
                    (actor.clone(), MemberRole::Owner as i32),
                    ("ptid:bob".into(), MemberRole::Member as i32),
                ]),
                membership_epoch: 1,
                mls_epoch: 1,
                active: true,
                updated_at_unix_ms: 1_000,
            }],
            messages: vec![RecoveryMessageProjection {
                conversation_id: conversation_id.clone(),
                event_id: "event-1".into(),
                event_sequence: 2,
                authority_event_hash: vec![5; 32],
                message_id: "message-1".into(),
                sender_ptid: actor,
                sender_device_id: "sender-device".into(),
                plaintext: "Message plus a voice note".into(),
                reply_to_message_id: None,
                thread_root_message_id: None,
                edited_text: None,
                edited_at_unix_ms: None,
                retracted: false,
                committed_at_unix_ms: 1_000,
            }],
            authority_heads: vec![RecoveryAuthorityHead {
                conversation_id,
                event_sequence: 2,
                event_hash: vec![5; 32],
                updated_at_unix_ms: 1_000,
            }],
            attachments: vec![RecoveryAttachmentMetadata {
                message_id: "message-1".into(),
                attachment_id: "voice".into(),
                metadata: voice.encode_to_vec(),
            }],
            retention_floors: vec![],
            redaction_tombstones: vec![],
            trust: vec![],
        }
    }

    #[test]
    fn snapshot_codec_stage_preserves_consumed_edit_reply_and_authority_identity() {
        use crate::recovery::{
            decode_recovery_revision, encode_recovery_revision, CanonicalRecoveryKdf,
        };

        let mut expected = archive();
        let mut reply = expected.messages[0].clone();
        reply.event_id = "reply-event".into();
        reply.event_sequence = 3;
        reply.authority_event_hash = vec![6; 32];
        reply.message_id = "reply-message".into();
        reply.plaintext = "originalneedle".into();
        reply.committed_at_unix_ms = 2_000;
        expected.messages.push(reply);
        expected.authority_heads[0] = RecoveryAuthorityHead {
            conversation_id: "conversation-1".into(),
            event_sequence: 4,
            event_hash: vec![7; 32],
            updated_at_unix_ms: 3_000,
        };
        expected.retention_floors.push(RecoveryRetentionFloor {
            station_peer_id: "station-1".into(),
            conversation_id: "conversation-1".into(),
            pruned_through_sequence: 1,
            authority_event_hash: vec![4; 32],
            policy_cutoff_unix_ms: Some(500),
            reason: "policy".into(),
            updated_at_unix_ms: 1_000,
        });
        let mut source = Connection::open_in_memory().unwrap();
        source.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let tx = source.transaction().unwrap();
        stage_history(&tx, &expected).unwrap();
        bind_restored_retention_floors(&tx, &expected.ptid, "source-device").unwrap();
        // Structural fixture identity only; no enrollment or live crypto proof.
        tx.execute(
            "INSERT INTO messaging_device_identity VALUES (
                1, 'ptid:alice', 'source-device', zeroblob(32), zeroblob(32),
                zeroblob(32), zeroblob(32), zeroblob(64), 'fixture-key', 2
             )",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO messaging_authority_events VALUES (
                'conversation-1', 'edit-event', 4, ?1, 3000
             )",
            params![[7u8; 32].as_slice()],
        )
        .unwrap();
        tx.execute(
            "UPDATE messaging_messages
             SET reply_to_message_id = 'message-1', thread_root_message_id = 'message-1',
                 edited_text = 'editedneedle', edited_at_unix_ms = 3000
             WHERE message_id = 'reply-message'",
            [],
        )
        .unwrap();
        expected.messages[1].reply_to_message_id = Some("message-1".into());
        expected.messages[1].thread_root_message_id = Some("message-1".into());
        expected.messages[1].edited_text = Some("editedneedle".into());
        expected.messages[1].edited_at_unix_ms = Some(3_000);
        let exported = snapshot(&tx, &expected.ptid, &expected.actor_identity_seed, 2).unwrap();
        assert_eq!(exported, expected);
        tx.commit().unwrap();

        let phrase = crate::recovery::generate_recovery_phrase().unwrap();
        let encoded = encode_recovery_revision(
            &CanonicalRecoveryKdf,
            &phrase,
            "edited-reply-revision",
            "source-device",
            4_000,
            7,
            &exported,
        )
        .unwrap();
        assert_eq!(encoded.format_version, 6);
        let decoded = decode_recovery_revision(
            &CanonicalRecoveryKdf,
            &phrase,
            &expected.ptid,
            "edited-reply-revision",
            &encoded.bytes,
            &encoded.sha256,
        )
        .unwrap();
        assert_eq!(decoded.recovery_epoch, 7);
        assert_eq!(decoded.archive, expected);

        let mut destination = Connection::open_in_memory().unwrap();
        destination.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let tx = destination.transaction().unwrap();
        stage_history(&tx, &decoded.archive).unwrap();
        bind_restored_retention_floors(&tx, &expected.ptid, "replacement-device").unwrap();
        tx.execute(
            "INSERT INTO messaging_device_identity VALUES (
                1, 'ptid:alice', 'replacement-device', zeroblob(32), zeroblob(32),
                zeroblob(32), zeroblob(32), zeroblob(64), 'fixture-key', 2
             )",
            [],
        )
        .unwrap();
        tx.commit().unwrap();
        let restored: (String, String, Option<String>, Option<String>, i64, i64) = destination
            .query_row(
                "SELECT plaintext, COALESCE(edited_text, plaintext), reply_to_message_id,
                        thread_root_message_id, committed_at_unix_ms, edited_at_unix_ms
                 FROM messaging_messages WHERE message_id = 'reply-message'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            restored,
            (
                "originalneedle".into(),
                "editedneedle".into(),
                Some("message-1".into()),
                Some("message-1".into()),
                2_000,
                3_000
            ),
        );
        let authority: (String, i64, Vec<u8>) = destination
            .query_row(
                "SELECT event_id, event_sequence, event_hash FROM messaging_authority_events
                 WHERE event_id = 'reply-event'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(authority, ("reply-event".into(), 3, vec![6; 32]));
        let index: String = destination
            .query_row(
                "SELECT plaintext FROM messaging_message_search_fts WHERE message_id = 'reply-message'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index, search_core::build_index_text("editedneedle"));
        for (needle, count) in [("editedneedle", 1_i64), ("originalneedle", 0)] {
            let matches: i64 = destination
                .query_row(
                    "SELECT COUNT(*) FROM messaging_message_search_fts
                 WHERE messaging_message_search_fts MATCH ?1 AND message_id = 'reply-message'",
                    params![needle],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(matches, count);
        }
        let tx = destination.transaction().unwrap();
        assert_eq!(
            snapshot(&tx, &expected.ptid, &expected.actor_identity_seed, 2).unwrap(),
            expected
        );
        apply_reconciliation(
            &tx,
            &RecoveryReconciliation {
                redactions: vec![RecoveryMessageRedactionTombstone {
                    conversation_id: "conversation-1".into(),
                    message_id: "reply-message".into(),
                    kind: "retracted".into(),
                    authority_sequence: 5,
                    authority_event_hash: vec![8; 32],
                    applied_at_unix_ms: 5_000,
                }],
            },
        )
        .unwrap();
        let redacted: (String, Option<String>, Option<i64>, bool) = tx
            .query_row(
                "SELECT plaintext, edited_text, edited_at_unix_ms, retracted
             FROM messaging_messages WHERE message_id = 'reply-message'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(redacted, (String::new(), None, None, true));
        let reexported = snapshot(&tx, &expected.ptid, &expected.actor_identity_seed, 2).unwrap();
        assert_eq!(reexported.messages.len(), 1);
        assert_eq!(reexported.messages[0], expected.messages[0]);
        assert_eq!(reexported.authority_heads, expected.authority_heads);
        assert_eq!(reexported.retention_floors, expected.retention_floors);
        assert_eq!(reexported.attachments, expected.attachments);
        assert!(reexported.redaction_tombstones.is_empty());
    }

    #[test]
    fn current_pending_format_replays_original_bytes_and_rejects_old_formats() {
        use crate::proto::recovery::StoreRecoveryRevisionRequest;
        use sha2::{Digest, Sha256};

        let opaque = b"reserved recovery ciphertext".to_vec();
        let request = StoreRecoveryRevisionRequest {
            revision_id: "reserved-revision".into(),
            format_version: super::super::MESSAGING_RECOVERY_FORMAT_VERSION,
            encrypted_archive_sha256: Sha256::digest(&opaque).to_vec(),
            encrypted_archive: opaque,
            expected_head: Some(RecoveryHead::default()),
            recovery_epoch: 1,
        };
        let mut bytes = request.encode_to_vec();
        bytes.extend_from_slice(&[0xa0, 0x06, 0x01]); // Preserve exact current request bytes.
        let pending =
            PendingRevision::decode(bytes.clone(), RecoveryMaster::from_bytes([9; 32])).unwrap();
        assert_eq!(pending.bytes(), bytes);
        assert_eq!(pending.format_version(), request.format_version);
        assert_eq!(pending.master().as_bytes(), &[9; 32]);
        for unsupported in [0, 1, 2, 3, 4, 5, 7] {
            let mut invalid = request.clone();
            invalid.format_version = unsupported;
            assert!(PendingRevision::decode(
                invalid.encode_to_vec(),
                RecoveryMaster::from_bytes([9; 32]),
            )
            .is_err());
        }
    }

    #[test]
    fn restores_voice_metadata_and_never_exports_orphaned_attachment_keys() {
        let mut database = Connection::open_in_memory().unwrap();
        database.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let expected = archive();
        let tx = database.transaction().unwrap();
        stage_history(&tx, &expected).unwrap();
        let reexport = || snapshot(&tx, &expected.ptid, &expected.actor_identity_seed, 2).unwrap();
        assert_eq!(reexport(), expected);
        tx.execute(
            "UPDATE messaging_messages SET hidden_for_actor = 1",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO message_redaction_tombstones
             VALUES ('conversation-1', 'message-1', 'hidden_for_actor', 2, ?1, 1000)",
            params![[5u8; 32].as_slice()],
        )
        .unwrap();
        let hidden = reexport();
        assert!(hidden.messages.is_empty());
        assert!(hidden.attachments.is_empty());
        assert_eq!(hidden.redaction_tombstones.len(), 1);
        validate_archive(&hidden).unwrap();
    }

    #[test]
    fn restores_retention_scope_and_removes_post_backup_redaction_material_before_commit() {
        let mut database = Connection::open_in_memory().unwrap();
        database.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let mut archived = archive();
        archived.retention_floors.push(RecoveryRetentionFloor {
            station_peer_id: "station-1".into(),
            conversation_id: "conversation-1".into(),
            pruned_through_sequence: 1,
            authority_event_hash: vec![4; 32],
            policy_cutoff_unix_ms: None,
            reason: "policy".into(),
            updated_at_unix_ms: 1_000,
        });
        let tx = database.transaction().unwrap();
        stage_history(&tx, &archived).unwrap();
        bind_restored_retention_floors(&tx, &archived.ptid, "replacement-device").unwrap();
        apply_reconciliation(
            &tx,
            &RecoveryReconciliation {
                redactions: vec![RecoveryMessageRedactionTombstone {
                    conversation_id: "conversation-1".into(),
                    message_id: "message-1".into(),
                    kind: "retracted".into(),
                    authority_sequence: 3,
                    authority_event_hash: vec![6; 32],
                    applied_at_unix_ms: 2_000,
                }],
            },
        )
        .unwrap();
        tx.commit().unwrap();
        let read: (String, String, bool, i64, i64, i64) = database
            .query_row(
                "SELECT floor.device_id, message.plaintext, message.retracted,
               (SELECT COUNT(*) FROM messaging_attachment_projections),
               (SELECT COUNT(*) FROM messaging_message_search_fts),
               (SELECT COUNT(*) FROM message_redaction_tombstones)
             FROM chat_retention_floor floor
             JOIN messaging_messages message USING (conversation_id)",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            read,
            (
                "replacement-device".to_string(),
                String::new(),
                true,
                0,
                0,
                1
            )
        );
        let read_tx = database.transaction().unwrap();
        let reexported =
            snapshot(&read_tx, &archived.ptid, &archived.actor_identity_seed, 2).unwrap();
        assert!(reexported.messages.is_empty());
        assert!(reexported.attachments.is_empty());
        assert!(reexported.redaction_tombstones.is_empty());
        assert_eq!(reexported.authority_heads, archived.authority_heads);
        validate_archive(&reexported).unwrap();
    }

    #[test]
    fn unconfirmed_revision_survives_reopen_and_cannot_be_replaced() {
        let path = std::env::temp_dir().join(format!("pt-recovery-{}.db", ulid::Ulid::new()));
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }
        let _cleanup = Cleanup(path.clone());
        let open = || {
            let database = Connection::open(&path).unwrap();
            database
                .pragma_update(None, "key", "recovery sqlite test fixture")
                .unwrap();
            database
        };
        let mut database = open();
        database.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let archive = archive();
        let scope = RevisionScope {
            station_peer_id: "station-1",
            actor_ptid: &archive.ptid,
            device_id: "device-1",
        };
        let phrase = crate::recovery::generate_recovery_phrase().unwrap();
        let pending = PendingRevision::prepare(
            scope,
            RecoveryHead::default(),
            &phrase,
            "revision-1",
            1_000,
            &archive,
        )
        .unwrap();
        let tx = database.transaction().unwrap();
        assert!(reserve_revision(&tx, scope, &pending).unwrap());
        tx.commit().unwrap();
        drop(database);

        let mut database = open();
        let tx = database.transaction().unwrap();
        let recovered = pending_revision(&tx, scope).unwrap().unwrap();
        assert_eq!(recovered.bytes(), pending.bytes());
        assert_eq!(recovered.master().as_bytes(), pending.master().as_bytes());
        assert!(!reserve_revision(&tx, scope, &pending).unwrap());
        assert!(pending_revision(
            &tx,
            RevisionScope {
                device_id: "device-2",
                ..scope
            }
        )
        .unwrap()
        .is_none());
        finish_revision(&tx, scope, "another-revision").unwrap();
        assert!(pending_revision(&tx, scope).unwrap().is_some());

        let request =
            crate::proto::recovery::StoreRecoveryRevisionRequest::decode(recovered.bytes())
                .unwrap();
        let mut receipt = StoreRecoveryRevisionResponse {
            revision_id: request.revision_id,
            recovery_epoch: request.recovery_epoch,
            encrypted_archive_sha256: request.encrypted_archive_sha256,
            created_at: Some(prost_types::Timestamp {
                seconds: 1,
                nanos: 0,
            }),
            exact_replay: true,
        };
        receipt.encrypted_archive_sha256[0] ^= 1;
        assert!(confirm_revision_receipt(&tx, scope, &recovered, &receipt).is_err());
        assert!(
            !pending_revision_status(&tx, scope)
                .unwrap()
                .unwrap()
                .receipt_verified
        );
        receipt.encrypted_archive_sha256[0] ^= 1;
        assert!(confirm_revision_receipt(&tx, scope, &recovered, &receipt).unwrap());
        assert!(
            pending_revision_status(&tx, scope)
                .unwrap()
                .unwrap()
                .receipt_verified
        );
        finish_revision(&tx, scope, pending.revision_id()).unwrap();
        assert!(pending_revision(&tx, scope).unwrap().is_none());
    }
}
