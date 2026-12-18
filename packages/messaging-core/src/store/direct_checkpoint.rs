//! Atomic fresh-Direct activation over the common Native SQLCipher schema.

use crate::contracts::{ConversationAuthorityMemberProjection, ConversationProjection};
use crate::inbox::direct_checkpoint::{
    direct_authority_checkpoint_projection, DirectAuthorityCheckpointTarget,
};
use crate::proto::chat::ConversationEvent;
use rusqlite::{params, OptionalExtension, Transaction};

pub fn bootstrap_direct_authority_checkpoint(
    transaction: &Transaction<'_>,
    events: &[ConversationEvent],
    target: &DirectAuthorityCheckpointTarget,
    local_ptid: &str,
    observed_at_unix_ms: i64,
) -> Result<bool, String> {
    let projection =
        direct_authority_checkpoint_projection(events, target, local_ptid, observed_at_unix_ms)?;
    install_direct_authority_checkpoint(
        transaction,
        &projection,
        target.event_sequence,
        &target.event_hash,
        observed_at_unix_ms,
    )
}

/// The caller supplies a projection verified by the shared public-event reader.
pub fn install_direct_authority_checkpoint(
    transaction: &Transaction<'_>,
    projection: &ConversationProjection,
    event_sequence: i64,
    event_hash: &[u8],
    observed_at_unix_ms: i64,
) -> Result<bool, String> {
    if projection.conversation_id.trim().is_empty()
        || projection.authority_station_id.trim().is_empty()
        || projection.kind != crate::proto::chat::ConversationKind::Direct as i32
        || projection.membership_epoch != 1
        || projection.mls_epoch != 0
        || event_sequence <= 0
        || event_hash.len() != 32
        || observed_at_unix_ms <= 0
    {
        return Err("messaging Direct authority checkpoint is invalid".into());
    }
    let head = transaction
        .query_row(
            "SELECT event_sequence, event_hash FROM messaging_authority_heads
         WHERE conversation_id = ?1",
            params![projection.conversation_id],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if let Some((sequence, hash)) = head {
        if sequence != event_sequence || hash != event_hash {
            return Err("messaging Direct authority checkpoint conflicts with local head".into());
        }
        install_projection(transaction, &projection, false)?;
        return Ok(false);
    }
    let committed_state_count = transaction
        .query_row(
            "SELECT
           (SELECT COUNT(*) FROM messaging_messages
             WHERE conversation_id = ?1 AND event_id <> '')
         + (SELECT COUNT(*) FROM messaging_consumption_markers WHERE conversation_id = ?1)
         + (SELECT COUNT(*) FROM messaging_local_commands WHERE conversation_id = ?1)
         + (SELECT COUNT(*) FROM direct_sessions WHERE conversation_id = ?1)",
            params![projection.conversation_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    if committed_state_count != 0 {
        return Err("messaging Direct authority checkpoint requires empty committed state".into());
    }
    install_projection(transaction, &projection, true)?;
    transaction
        .execute(
            "INSERT INTO messaging_authority_heads(
           conversation_id, event_sequence, event_hash, updated_at_unix_ms
         ) VALUES (?1, ?2, ?3, ?4)",
            params![
                projection.conversation_id,
                event_sequence,
                event_hash,
                observed_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(true)
}

fn install_projection(
    transaction: &Transaction<'_>,
    projection: &ConversationProjection,
    allow_insert: bool,
) -> Result<(), String> {
    let persisted = transaction
        .query_row(
            "SELECT authority_station_id, federation_id, kind, name, description,
                avatar_object_id, owner_ptid, membership_epoch, mls_epoch, active
         FROM messaging_conversations WHERE conversation_id = ?1",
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
        .map_err(|error| error.to_string())?;
    if let Some(persisted) = persisted {
        if persisted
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
            return Err("messaging Direct authority checkpoint projection mismatch".into());
        }
        let members = {
            let mut statement = transaction
                .prepare(
                    "SELECT ptid, role, home_station_peer_id, muted, muted_until_unix_ms
                 FROM messaging_conversation_members
                 WHERE conversation_id = ?1 AND active = 1 ORDER BY ptid ASC",
                )
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map(params![projection.conversation_id], |row| {
                    Ok(ConversationAuthorityMemberProjection {
                        ptid: row.get(0)?,
                        role: row.get(1)?,
                        home_station_peer_id: row.get(2)?,
                        muted: row.get(3)?,
                        muted_until_unix_ms: row.get(4)?,
                    })
                })
                .map_err(|error| error.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?
        };
        if members != projection.members {
            return Err("messaging Direct authority checkpoint member projection mismatch".into());
        }
        return Ok(());
    }
    if !allow_insert {
        return Err("messaging Direct authority checkpoint requires a local projection".into());
    }
    transaction
        .execute(
            "INSERT INTO messaging_conversations(
           conversation_id, authority_station_id, federation_id, kind, name,
           description, avatar_object_id, owner_ptid, membership_epoch, mls_epoch,
           active, updated_at_unix_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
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
                projection.active,
                projection.updated_at_unix_ms
            ],
        )
        .map_err(|error| error.to_string())?;
    for member in &projection.members {
        transaction
            .execute(
                "INSERT INTO messaging_conversation_members(
               conversation_id, ptid, role, home_station_peer_id, muted,
               muted_until_unix_ms, active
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inbox::direct_checkpoint::tests::{genesis, target};
    use crate::store::MESSAGING_SCHEMA_SQL;
    use rusqlite::Connection;

    #[test]
    fn fresh_device_restores_projection_and_head_without_historical_delivery() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let event = genesis();
        let target = target(&event);
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction,
                std::slice::from_ref(&event),
                &target,
                "ptid:bob",
                100,
            )
            .unwrap());
            transaction.commit().unwrap();
        }
        assert_eq!(
            connection
                .query_row(
                    "SELECT authority_station_id, membership_epoch FROM messaging_conversations",
                    [],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
                )
                .unwrap(),
            ("station-local".into(), 1)
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM messaging_conversation_members",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            2
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT event_sequence, event_hash FROM messaging_authority_heads",
                    [],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .unwrap(),
            (1, event.event_hash.clone())
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT (SELECT COUNT(*) FROM messaging_messages
                              WHERE event_id <> '')
             + (SELECT COUNT(*) FROM messaging_consumption_markers)
             + (SELECT COUNT(*) FROM messaging_local_commands)
             + (SELECT COUNT(*) FROM direct_sessions)",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0
        );
        let transaction = connection.transaction().unwrap();
        assert!(!bootstrap_direct_authority_checkpoint(
            &transaction,
            std::slice::from_ref(&event),
            &target,
            "ptid:bob",
            200,
        )
        .unwrap());
    }

    #[test]
    fn invalid_chain_or_actor_leaves_fresh_store_empty() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let event = genesis();
        let target = target(&event);
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction,
                std::slice::from_ref(&event),
                &target,
                "ptid:carol",
                100,
            )
            .is_err());
        }
        let mut tampered = event.clone();
        tampered.event_hash[0] ^= 1;
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction,
                &[tampered],
                &target,
                "ptid:bob",
                100,
            )
            .is_err());
        }
        assert_eq!(
            connection
                .query_row(
                    "SELECT (SELECT COUNT(*) FROM messaging_conversations)
             + (SELECT COUNT(*) FROM messaging_authority_heads)",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn checkpoint_refuses_committed_state_without_rewriting_it() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        connection.execute(
            "INSERT INTO messaging_consumption_markers(
               item_id, event_id, conversation_id, payload_sha256, consumed_at_unix_ms
             ) VALUES ('item-1', 'event-1', 'direct-1', zeroblob(32), 10)", [],
        ).unwrap();
        let event = genesis();
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction, std::slice::from_ref(&event), &target(&event), "ptid:bob", 100,
            ).unwrap_err().contains("requires empty committed state"));
        }
        assert_eq!(connection.query_row(
            "SELECT COUNT(*) FROM messaging_consumption_markers", [],
            |row| row.get::<_, i64>(0),
        ).unwrap(), 1);
        assert_eq!(connection.query_row(
            "SELECT (SELECT COUNT(*) FROM messaging_conversations)
             + (SELECT COUNT(*) FROM messaging_authority_heads)", [],
            |row| row.get::<_, i64>(0),
        ).unwrap(), 0);
    }

    #[test]
    fn failed_head_write_rolls_back_projection_and_members() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        connection.execute_batch(
            "CREATE TRIGGER reject_head BEFORE INSERT ON messaging_authority_heads
             BEGIN SELECT RAISE(ABORT, 'head persistence failed'); END;",
        ).unwrap();
        let event = genesis();
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction, std::slice::from_ref(&event), &target(&event), "ptid:bob", 100,
            ).unwrap_err().contains("head persistence failed"));
        }
        assert_eq!(connection.query_row(
            "SELECT (SELECT COUNT(*) FROM messaging_conversations)
             + (SELECT COUNT(*) FROM messaging_conversation_members)
             + (SELECT COUNT(*) FROM messaging_authority_heads)", [],
            |row| row.get::<_, i64>(0),
        ).unwrap(), 0);
    }

    #[test]
    fn checkpoint_never_overwrites_an_existing_head_or_member_projection() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let event = genesis();
        let target = target(&event);
        {
            let transaction = connection.transaction().unwrap();
            bootstrap_direct_authority_checkpoint(
                &transaction,
                std::slice::from_ref(&event),
                &target,
                "ptid:bob",
                100,
            )
            .unwrap();
            transaction.commit().unwrap();
        }
        connection
            .execute(
                "UPDATE messaging_conversation_members SET home_station_peer_id = 'other-station'
             WHERE ptid = 'ptid:bob'",
                [],
            )
            .unwrap();
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction,
                std::slice::from_ref(&event),
                &target,
                "ptid:bob",
                200,
            )
            .unwrap_err()
            .contains("member projection mismatch"));
        }
        connection
            .execute(
                "UPDATE messaging_authority_heads SET event_sequence = 2",
                [],
            )
            .unwrap();
        {
            let transaction = connection.transaction().unwrap();
            assert!(bootstrap_direct_authority_checkpoint(
                &transaction,
                std::slice::from_ref(&event),
                &target,
                "ptid:bob",
                200,
            )
            .unwrap_err()
            .contains("conflicts with local head"));
        }
        assert_eq!(
            connection
                .query_row(
                    "SELECT event_sequence FROM messaging_authority_heads",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            2
        );
    }
}
