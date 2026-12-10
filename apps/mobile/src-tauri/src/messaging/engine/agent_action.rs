//! Narrow Agent port into the original Direct/MLS preparers and outbox.
use super::*;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AgentTextSend {
    pub conversation_id: String,
    pub text: String,
    pub observed_sequence: String,
    pub observed_event_hash: String,
}

impl AgentTextSend {
    pub(crate) fn context(&self) -> Result<(i64, Vec<u8>, Vec<u8>), String> {
        validate_id(&self.conversation_id)?;
        let sequence = self.observed_sequence.parse::<i64>().map_err(|_| "MESSAGE_ARGUMENTS_INVALID")?;
        let hash = hex::decode(&self.observed_event_hash).map_err(|_| "MESSAGE_ARGUMENTS_INVALID")?;
        if sequence < 0 || sequence.to_string() != self.observed_sequence
            || hex::encode(&hash) != self.observed_event_hash
            || (sequence == 0 && !hash.is_empty()) || (sequence > 0 && hash.len() != 32)
            || self.text.trim().is_empty() || self.text.len() > 16 * 1024 || self.text.contains('\0')
        {
            return Err("MESSAGE_ARGUMENTS_INVALID".into());
        }
        let context = serde_json::to_vec(&json!([self.conversation_id, self.text,
            self.observed_sequence, self.observed_event_hash])).map_err(|_| "MESSAGE_ARGUMENTS_INVALID")?;
        Ok((sequence, hash, Sha256::digest(context).to_vec()))
    }
}

pub(crate) fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 255 || id.trim() != id || id.contains('\0') {
        return Err("MESSAGE_ARGUMENTS_INVALID".into());
    }
    Ok(())
}

fn keyed_id(actor: &str, key: &str, kind: &str) -> Result<String, String> {
    validate_id(actor)?;
    if key.is_empty() || key.len() > 128 || key.trim() != key || key.contains('\0') {
        return Err("MESSAGE_ARGUMENTS_INVALID".into());
    }
    let input = serde_json::to_vec(&json!(["mobile-message-tool", actor, key, kind]))
        .map_err(|_| "MESSAGE_ARGUMENTS_INVALID")?;
    let digest = Sha256::digest(input);
    Ok(Ulid::from_bytes(digest[..16].try_into().map_err(|_| "MESSAGE_ARGUMENTS_INVALID")?).to_string())
}

impl MobileMessagingEngine {
    pub(crate) fn agent_conversations(&self, query: &str, limit: u32) -> Result<Value, String> {
        if query.len() > 255 || query.contains('\0') || !(1..=20).contains(&limit) {
            return Err("MESSAGE_ARGUMENTS_INVALID".into());
        }
        let query = query.to_lowercase();
        let mut rows: Vec<_> = self.conversations()?.into_iter().filter(|c| c.active
            && matches!(c.kind, 1 | 2) && c.members.iter().any(|m| m.ptid == self.scope.actor_ptid)
            && (c.name.to_lowercase().contains(&query) || c.conversation_id.to_lowercase().contains(&query)
                || c.members.iter().any(|m| m.ptid.to_lowercase().contains(&query)))).collect();
        rows.sort_by(|a, b| b.updated_at_unix_ms.cmp(&a.updated_at_unix_ms)
            .then_with(|| a.conversation_id.cmp(&b.conversation_id)));
        let more = rows.len() > limit as usize;
        rows.truncate(limit as usize);
        let rows: Vec<_> = rows.into_iter().map(|c| json!({
            "conversation_id": c.conversation_id, "name": c.name, "kind": c.kind,
            "member_ptids": c.members.iter().map(|m| &m.ptid).collect::<Vec<_>>(),
        })).collect();
        Ok(json!({ "actor_ptid": self.scope.actor_ptid, "conversations": rows, "has_more": more }))
    }

    pub(crate) fn agent_message_page(&self, conversation: &str, limit: u32) -> Result<Value, String> {
        validate_id(conversation)?;
        if !(1..=20).contains(&limit) { return Err("MESSAGE_ARGUMENTS_INVALID".into()); }
        self.store.agent_message_page(conversation, &self.scope.actor_ptid, limit)
    }

    pub(crate) fn agent_message_status(&self, conversation: &str, command: &str) -> Result<Value, String> {
        validate_id(conversation)?;
        validate_id(command)?;
        self.store.agent_message_command(conversation, &self.scope.actor_ptid, &self.scope.device_id,
            command, None)?.ok_or_else(|| "MESSAGE_COMMAND_NOT_FOUND".into())
    }

    pub(crate) fn submit_agent_text(
        &self, key: &str, input: &AgentTextSend,
        publish: &mut impl FnMut(&mut dyn FnMut() -> Result<Value, String>) -> Result<Value, String>,
        admit: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<Value, String> {
        let (sequence, hash, context) = input.context()?;
        let command_id = keyed_id(&self.scope.actor_ptid, key, "command")?;
        let message_id = keyed_id(&self.scope.actor_ptid, key, "message")?;
        if let Some(result) = self.store.agent_message_command(
            &input.conversation_id, &self.scope.actor_ptid, &self.scope.device_id,
            &command_id, Some(&context),
        )? {
            return Ok(result);
        }
        let token = self.access_token()?;
        let plan = self.prepare_send_plan(&token, &input.conversation_id)?;
        if (plan.authority_sequence, plan.authority_hash.as_slice()) != (sequence, hash.as_slice()) {
            return Err("MESSAGE_AUTHORITY_CONFLICT".into());
        }
        let timestamp = now_unix_ms();
        let kind = ConversationKind::try_from(plan.conversation_kind)
            .map_err(|_| "MESSAGE_CONVERSATION_UNAVAILABLE")?;
        let bootstraps = if kind == ConversationKind::Direct {
            DirectSessionBootstrapper::new(
                self.store.clone(), self.core_endpoint(), self.actor_identity.clone(),
            )?.prepare_missing(&input.conversation_id, &plan.required_endpoints, timestamp,
                &StationKeyBundleTransport::new(self.scope.station_origin.clone(), token, self.scope.device_id.clone())?)?
        } else { vec![] };
        // Account/foreground/engine publication precedes the send lock. The
        // original suspend owner can wait for a worker holding this same lock;
        // acquiring runtime admission while holding it would form a cycle.
        publish(&mut || {
            let _guard = self.send_intent_lock.lock().map_err(|_| "MESSAGE_SEND_UNAVAILABLE")?;
            if let Some(result) = self.store.agent_message_command(
                &input.conversation_id, &self.scope.actor_ptid, &self.scope.device_id,
                &command_id, Some(&context),
            )? { return Ok(result); }
            match kind {
                ConversationKind::Direct => {
                    DirectOutboundPreparer::new(self.store.clone(), self.proto_endpoint())?.prepare_send_with_commit(
                        &plan, &DirectSendIntent { command_id: &command_id, message_id: &message_id,
                            conversation_id: &input.conversation_id, plaintext: &input.text,
                            reply_to_message_id: "", thread_root_message_id: "", attachments: &[],
                            mentions: &MessageMentions::empty(), client_timestamp_unix_ms: timestamp },
                        &bootstraps, |commit| self.store.persist_direct_send_with_admission(commit, Some(&context), admit),
                    )?;
                }
                ConversationKind::Group => {
                    MlsOutboundPreparer::new(self.store.clone(), self.mls_manager.clone(), self.proto_endpoint())?
                        .prepare_send_with_commit(&plan, &GroupSendTextIntent {
                            command_id: &command_id, message_id: &message_id, conversation_id: &input.conversation_id,
                            plaintext: &input.text, reply_to_message_id: "", thread_root_message_id: "",
                            attachments: &[], mentions: &MessageMentions::empty(), client_timestamp_unix_ms: timestamp,
                        }, |commit| self.store.persist_mls_send_with_admission(commit, Some(&context), admit))?;
                }
                _ => return Err("MESSAGE_CONVERSATION_UNAVAILABLE".into()),
            }
            // The original lifecycle worker submits/retries these exact bytes.
            self.agent_message_status(&input.conversation_id, &command_id)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn approved_message_context_is_exact_and_keyed_identity_does_not_change_with_text() {
        let mut input = AgentTextSend { conversation_id: "direct-1".into(), text: "approved".into(),
            observed_sequence: "0".into(), observed_event_hash: "".into() };
        let context = input.context().unwrap().2;
        input.text = "changed".into();
        assert_ne!(input.context().unwrap().2, context);
        let command = keyed_id("ptid:alice", "original-call", "command").unwrap();
        assert_eq!(command, keyed_id("ptid:alice", "original-call", "command").unwrap());
        assert_ne!(command, keyed_id("ptid:alice", "original-call", "message").unwrap());
        assert_ne!(command, keyed_id("ptid:bob", "original-call", "command").unwrap());
        assert!(Ulid::from_string(&command).is_ok());
        for sequence in ["01", "-1", "9223372036854775808", " 0"] {
            input.observed_sequence = sequence.into();
            assert!(input.context().is_err());
        }
        input.observed_sequence = "0".into();
        input.observed_event_hash = "ab".repeat(32);
        assert!(input.context().is_err());
        input.observed_sequence = "1".into();
        assert!(input.context().is_ok());
        input.observed_event_hash = "AB".repeat(32);
        assert!(input.context().is_err());
        input.observed_event_hash = "ab".repeat(32);
        input.text = "文".repeat(6000);
        assert!(input.context().is_err());
    }
}
