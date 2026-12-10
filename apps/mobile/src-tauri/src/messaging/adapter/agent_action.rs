//! Agent reads and admission context at the original encrypted Message store.
use super::*;
use serde_json::{json, Value};

const INVALID: &str = "MESSAGE_COMMAND_INVALID";

pub(super) fn bind_send_context(
    tx: &Transaction<'_>, command: &str, context: Option<&[u8]>,
) -> Result<(), String> {
    let Some(context) = context else { return Ok(()); };
    if context.len() != 32 { return Err(INVALID.into()); }
    let changed = tx.execute(
        "UPDATE messaging_command_outbox SET admission_context_sha256 = ?2
         WHERE command_id = ?1 AND length(admission_context_sha256) = 0",
        params![command, context],
    ).map_err(|_| INVALID)?;
    if changed != 1 { return Err(INVALID.into()); }
    Ok(())
}

pub(crate) fn require_conversation(
    tx: &Transaction<'_>, conversation: &str, actor: &str,
) -> Result<(), String> {
    let allowed: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM messaging_conversations c
         JOIN messaging_conversation_members m ON m.conversation_id = c.conversation_id
         WHERE c.conversation_id = ?1 AND c.active = 1 AND c.kind IN (1, 2)
           AND m.ptid = ?2 AND m.active = 1)",
        params![conversation, actor], |row| row.get(0),
    ).map_err(|_| INVALID)?;
    if !allowed { return Err("MESSAGE_CONVERSATION_UNAVAILABLE".into()); }
    Ok(())
}

impl MobileMessagingStore {
    pub(crate) fn agent_message_page(
        &self, conversation: &str, actor: &str, limit: u32,
    ) -> Result<Value, String> {
        self.with_transaction(|tx| {
            require_conversation(tx, conversation, actor)?;
            let (sequence, hash) = tx.query_row(
                "SELECT event_sequence, event_hash FROM messaging_authority_heads WHERE conversation_id = ?1",
                params![conversation], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            ).optional().map_err(|_| INVALID)?.unwrap_or((0, vec![]));
            if sequence < 0 || (sequence == 0 && !hash.is_empty()) || (sequence > 0 && hash.len() != 32) {
                return Err(INVALID.into());
            }
            // Use the original merged projection and redaction mapper.
            let mut statement = tx.prepare(&format!(
                "{CONVERSATION_MESSAGE_ROWS}
                 SELECT event_id, event_sequence, message_id, sender_ptid, sender_device_id,
                        plaintext, delivery_state, committed_at_unix_ms, reply_to_message_id,
                        thread_root_message_id, edited_text, edited_at_unix_ms, retracted,
                        hidden_for_actor, moderated, moderation_reason_code
                 FROM conversation_messages
                 ORDER BY pending_rank DESC, event_sequence DESC, committed_at_unix_ms DESC, message_id DESC
                 LIMIT ?2"
            )).map_err(|_| INVALID)?;
            let mut rows = statement.query_map(params![conversation, limit + 1], conversation_message_from_row)
                .map_err(|_| INVALID)?.collect::<Result<Vec<_>, _>>().map_err(|_| INVALID)?;
            let more = rows.len() > limit as usize;
            rows.truncate(limit as usize);
            rows.reverse();
            let messages: Vec<_> = rows.into_iter().map(|row| {
                let text = row.edited_text.as_deref().unwrap_or(&row.plaintext);
                let end = text.char_indices().map(|(index, _)| index)
                    .find(|index| *index > 16 * 1024).unwrap_or(text.len());
                let end = end.min(16 * 1024);
                let mut safe_end = end;
                while !text.is_char_boundary(safe_end) { safe_end -= 1; }
                json!({ "message_id": row.message_id, "sender_ptid": row.sender_ptid,
                    "text": &text[..safe_end], "text_truncated": safe_end < text.len(),
                    "state": row.state, "event_sequence": row.event_sequence.map(|n| n.to_string()),
                    "retracted": row.retracted, "moderated": row.moderated,
                    "reply_to_message_id": row.reply_to_message_id,
                    "thread_root_message_id": row.thread_root_message_id })
            }).collect();
            Ok(json!({ "actor_ptid": actor, "conversation_id": conversation,
                "observed_sequence": sequence.to_string(), "observed_event_hash": hex::encode(hash),
                "messages": messages, "has_older_messages": more }))
        })
    }

    /// Read the exact original command and immutable approved context. A later
    /// UI edit or missing local bytes can never authorize a replacement send.
    pub(crate) fn agent_message_command(
        &self, conversation: &str, actor: &str, device: &str, command_id: &str,
        expected_context: Option<&[u8]>,
    ) -> Result<Option<Value>, String> {
        self.with_transaction(|tx| {
            require_conversation(tx, conversation, actor)?;
            let row = tx.query_row(
                "SELECT o.conversation_id, o.command_bytes, o.state, o.admission_context_sha256,
                        l.conversation_id, l.command_bytes, l.state,
                        a.conversation_id, a.message_id, a.state
                 FROM messaging_command_outbox o
                 LEFT JOIN messaging_local_commands l ON l.command_id = o.command_id
                 LEFT JOIN messaging_command_attempts a ON a.command_id = o.command_id
                 WHERE o.command_id = ?1",
                params![command_id], |row| Ok((
                    row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?, row.get::<_, String>(2)?,
                    row.get::<_, Vec<u8>>(3)?, row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<Vec<u8>>>(5)?, row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?, row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                )),
            ).optional().map_err(|_| INVALID)?;
            let Some((scope, bytes, state, context, local_scope, local_bytes, local_state,
                attempt_scope, message_id, attempt_state)) = row else { return Ok(None); };
            if scope != conversation || local_scope.as_deref() != Some(conversation)
                || attempt_scope.as_deref() != Some(conversation)
                || local_bytes.as_deref() != Some(bytes.as_slice()) || context.len() != 32
                || expected_context.is_some_and(|expected| expected != context)
            {
                return Err("MESSAGE_COMMAND_CONTEXT_CONFLICT".into());
            }
            let command = ChatCommand::decode(bytes.as_slice()).map_err(|_| INVALID)?;
            let sender = command.sender.as_ref().ok_or(INVALID)?;
            let Some(chat_command::Payload::SendMessage(send)) = command.payload.as_ref() else {
                return Err(INVALID.into());
            };
            if command.command_id != command_id || command.conversation_id != conversation
                || sender.ptid != actor || sender.device_id != device
                || message_id.as_deref() != Some(send.message_id.as_str())
                || !send.attachments.is_empty() || !send.reply_to_message_id.is_empty()
                || !send.thread_root_message_id.is_empty()
            {
                return Err(INVALID.into());
            }
            let committed = state == "committed";
            if committed && (local_state.as_deref() != Some("committed")
                || attempt_state.as_deref() != Some("committed"))
            {
                return Err(INVALID.into());
            }
            let has_projection: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_message_projections
                 WHERE conversation_id = ?1 AND message_id = ?2 AND sender_ptid = ?3 AND sender_device_id = ?4)",
                params![conversation, send.message_id, actor, device], |row| row.get(0),
            ).map_err(|_| INVALID)?;
            let has_pending: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_pending_messages
                 WHERE conversation_id = ?1 AND message_id = ?2 AND sender_ptid = ?3 AND sender_device_id = ?4)",
                params![conversation, send.message_id, actor, device], |row| row.get(0),
            ).map_err(|_| INVALID)?;
            let authority_consumed: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM messaging_message_projections p
                 JOIN messaging_authority_events e ON e.conversation_id = p.conversation_id
                   AND e.event_id = p.event_id AND e.event_sequence = p.event_sequence
                 WHERE p.conversation_id = ?1 AND p.message_id = ?2)",
                params![conversation, send.message_id], |row| row.get(0),
            ).map_err(|_| INVALID)?;
            if committed && !authority_consumed { return Err("MESSAGE_COMMAND_READBACK_UNAVAILABLE".into()); }
            if (committed && !has_projection) || (!committed && !has_pending && !has_projection) {
                return Err("MESSAGE_COMMAND_READBACK_UNAVAILABLE".into());
            }
            let outcome = match state.as_str() {
                "committed" => "COMMITTED",
                "prepared" | "submitted" | "accepted" | "pending" | "retry_scheduled" => "PENDING_SUBMISSION",
                "failed" => "FAILED",
                "superseded" => "SUPERSEDED",
                _ => return Err(INVALID.into()),
            };
            Ok(Some(json!({ "actor_ptid": actor, "conversation_id": conversation, "command_id": command_id,
                "message_id": send.message_id, "state": outcome, "delivery_confirmed": false,
                "admission_context_sha256": hex::encode(context) })))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use messaging_core::outbox::{DirectOutboundPreparer, DirectSendIntent};
    use messaging_core::codec::private_content::MessageMentions;
    use messaging_core::proto::{actor_device_ref, chat::{PrepareConversationCommandResponse, CryptoEndpoint}};
    use std::sync::Arc;

    fn seed(store: &MobileMessagingStore) {
        store.connection.lock().unwrap().execute_batch(
            "INSERT INTO messaging_conversations(conversation_id, authority_station_id, federation_id,
                kind, name, owner_ptid, membership_epoch, mls_epoch, active, updated_at_unix_ms)
             VALUES('self-direct', 'station-1', '', 1, 'Saved messages', 'ptid:alice', 1, 0, 1, 20);
             INSERT INTO messaging_conversation_members(conversation_id, ptid, role, active)
             VALUES('self-direct', 'ptid:alice', 1, 1);"
        ).unwrap();
    }

    fn prepare(store: &Arc<MobileMessagingStore>, context: &[u8], admit: &mut dyn FnMut() -> Result<(), String>) -> Result<(), String> {
        let plan = PrepareConversationCommandResponse {
            conversation_id: "self-direct".into(), conversation_kind: 1, authority_sequence: 0,
            authority_hash: vec![], membership_epoch: 1, mls_epoch: 0,
            required_endpoints: vec![actor_device_ref("ptid:alice", "device-1")],
            delivery_plan_sha256: vec![7; 32], authority_station_peer_id: "station-1".into(),
            ..Default::default()
        };
        DirectOutboundPreparer::new(store.clone(), CryptoEndpoint { ptid: "ptid:alice".into(), device_id: "device-1".into() })?
            .prepare_send_with_commit(&plan, &DirectSendIntent {
                command_id: "command-1", message_id: "message-1", conversation_id: "self-direct",
                plaintext: "original approved text", reply_to_message_id: "", thread_root_message_id: "",
                attachments: &[], mentions: &MessageMentions::empty(), client_timestamp_unix_ms: 20,
            }, &[], |commit| store.persist_direct_send_with_admission(commit, Some(context), admit))?;
        Ok(())
    }

    #[test]
    fn original_message_outbox_reopens_and_reads_the_same_command_after_receipt_loss_and_later_edit() {
        let root = std::env::temp_dir().join(format!("mobile-agent-message-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("messages.db");
        let store = Arc::new(MobileMessagingStore::open(&path, &[9; 32]).unwrap());
        seed(&store);
        let mut effects = 0;
        prepare(&store, &[8; 32], &mut || { effects += 1; Ok(()) }).unwrap();
        let initial = store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", Some(&[8; 32])).unwrap().unwrap();
        assert_eq!(initial["state"], "PENDING_SUBMISSION");
        drop(store);
        let store = MobileMessagingStore::open(&path, &[9; 32]).unwrap();
        assert_eq!(store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", Some(&[8; 32])).unwrap().unwrap(), initial);
        assert!(store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", Some(&[2; 32])).is_err());
        let bytes: Vec<u8> = store.connection.lock().unwrap().query_row(
            "SELECT command_bytes FROM messaging_command_outbox WHERE command_id = 'command-1'", [], |row| row.get(0)
        ).unwrap();
        store.connection.lock().unwrap().execute_batch(
            "INSERT INTO messaging_message_projections(conversation_id, event_id, event_sequence,
                message_id, sender_ptid, sender_device_id, plaintext, delivery_state, committed_at_unix_ms, edited_text)
             VALUES('self-direct', 'event-1', 1, 'message-1', 'ptid:alice', 'device-1',
                'original approved text', 'committed', 30, 'later UI edit');
             DELETE FROM messaging_pending_messages;
             INSERT INTO messaging_authority_events(conversation_id, event_id, event_sequence, event_hash, committed_at_unix_ms)
             VALUES('self-direct', 'event-1', 1, zeroblob(32), 30);
             UPDATE messaging_local_commands SET state = 'committed';
             UPDATE messaging_command_outbox SET state = 'committed';
             UPDATE messaging_command_attempts SET state = 'committed';"
        ).unwrap();
        let committed = store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", Some(&[8; 32])).unwrap().unwrap();
        assert_eq!(committed["message_id"], "message-1");
        assert_eq!(committed["state"], "COMMITTED");
        assert_eq!(committed["delivery_confirmed"], false);
        assert_eq!(effects, 1);
        let current: Vec<u8> = store.connection.lock().unwrap().query_row(
            "SELECT command_bytes FROM messaging_command_outbox WHERE command_id = 'command-1'", [], |row| row.get(0)
        ).unwrap();
        assert_eq!(current, bytes);
        assert_eq!(store.agent_message_page("self-direct", "ptid:alice", 20).unwrap()["messages"][0]["text"], "later UI edit");
        assert!(store.agent_message_command("self-direct", "ptid:alice", "foreign-device", "command-1", None).is_err());
        assert!(store.agent_message_page("self-direct", "ptid:bob", 20).is_err());
        drop(store);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cancellation_or_original_context_binding_failure_rolls_back_all_message_rows() {
        let store = Arc::new(MobileMessagingStore::in_memory().unwrap());
        seed(&store);
        assert_eq!(prepare(&store, &[8; 32], &mut || Err("cancelled".into())).unwrap_err(), "cancelled");
        assert!(prepare(&store, &[8; 31], &mut || Ok(())).is_err());
        for table in ["messaging_local_commands", "messaging_command_outbox", "messaging_command_attempts", "messaging_pending_messages"] {
            let count: i64 = store.connection.lock().unwrap().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap();
            assert_eq!(count, 0, "{table}");
        }
    }

    #[test]
    fn corrupt_or_partial_original_command_readback_cannot_become_committed_or_replay() {
        let store = Arc::new(MobileMessagingStore::in_memory().unwrap());
        seed(&store);
        prepare(&store, &[8; 32], &mut || Ok(())).unwrap();
        store.connection.lock().unwrap().execute_batch("UPDATE messaging_command_outbox SET state = 'committed'").unwrap();
        assert!(store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", None).is_err());
        store.connection.lock().unwrap().execute_batch(
            "UPDATE messaging_command_outbox SET state = 'prepared', command_bytes = X'00'"
        ).unwrap();
        assert!(store.agent_message_command("self-direct", "ptid:alice", "device-1", "command-1", None).is_err());
    }

    #[test]
    fn version_conflict_or_removed_member_refuses_before_execution_admission() {
        for revoked in [false, true] {
            let store = Arc::new(MobileMessagingStore::in_memory().unwrap());
            seed(&store);
            if revoked {
                store.connection.lock().unwrap().execute_batch(
                    "UPDATE messaging_conversation_members SET active = 0"
                ).unwrap();
            } else {
                store.connection.lock().unwrap().execute_batch(
                    "INSERT INTO messaging_authority_heads VALUES('self-direct', 1, zeroblob(32), 30)"
                ).unwrap();
            }
            let mut effects = 0;
            assert!(prepare(&store, &[8; 32], &mut || { effects += 1; Ok(()) }).is_err());
            assert_eq!(effects, 0);
            assert!(store.command_status("command-1").unwrap().is_none());
        }
    }
}
