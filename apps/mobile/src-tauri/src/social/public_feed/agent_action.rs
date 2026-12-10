//! Narrow Agent port into the original signed public-feed owner.
use sha2::{Digest, Sha256};

use super::*;

fn scope(session: &AuthenticatedNativeSession) -> FeedScope {
    FeedScope {
        station_peer_id: session.station_peer_id().into(), actor_ptid: session.actor_ptid().into(),
        device_id: session.device_id().into(), session_id: session.session_id().into(),
        lifecycle_generation: session.lifecycle_generation(),
    }
}

pub(crate) fn agent_public_feed_ready<R: Runtime>(
    app: &AppHandle<R>, session: &AuthenticatedNativeSession, versions: (u64, u64),
) -> Result<(), String> {
    let ctx = Context::admit_at(app, &scope(session), Some(versions.0), Some(versions.1))?;
    ctx.publish(app, || {
        let root = root_bytes(&ctx.actor_key(app)?)?;
        let (key_id, writer) = ctx.writer(&root)?;
        if let Some(bundle) = ctx.open(app)?.authorization(session.actor_ptid(), &root)? {
            let grant = bundle.writer_grant.and_then(|grant| grant.statement).ok_or(INVALID)?;
            if grant.device_id != session.device_id() || grant.signing_key_id != key_id
                || grant.device_public_key != root_bytes(&writer)?
            {
                return Err(WRITER.into());
            }
        }
        Ok(())
    })
}

fn command_output(command: &str, event: &FeedEvent, confirmed: bool, home: &str) -> Result<Value, String> {
    let payload: FeedPayload = feed::decode_canonical(&event.payload).map_err(|e| e.to_string())?;
    let Some(feed_payload::Mutation::Post(post)) = payload.mutation else { return Err(INVALID.into()); };
    let statement = event.statement.as_ref().ok_or(INVALID)?;
    if statement.kind != FeedEventKind::PostCreated as i32 { return Err(INVALID.into()); }
    Ok(json!({ "actor_ptid": statement.actor_ptid, "command_id": command,
        "state": if confirmed { "COMMITTED" } else { "PENDING_SUBMISSION" },
        "post_id": post.post_id, "sequence": statement.sequence.to_string(),
        "public_post_ref": format!("oss://{home}/post/{}", post.post_id), "visibility": "public" }))
}

pub(crate) fn read_agent_public_command<R: Runtime>(
    app: &AppHandle<R>, session: &AuthenticatedNativeSession, versions: (u64, u64), command: &str,
) -> Result<Value, String> {
    let ctx = Context::admit_at(app, &scope(session), Some(versions.0), Some(versions.1))?;
    ctx.publish(app, || {
        let root = root_bytes(&ctx.actor_key(app)?)?;
        let (event, confirmed) = ctx.open(app)?.command_status(session.actor_ptid(), &root, command)?
            .ok_or("FEED_NOT_FOUND")?;
        command_output(command, &event, confirmed, session.station_peer_id())
    })
}

pub(crate) async fn read_agent_public_head<R: Runtime>(
    app: &AppHandle<R>, session: &AuthenticatedNativeSession, versions: (u64, u64),
) -> Result<Value, String> {
    let ctx = Context::admit_at(app, &scope(session), Some(versions.0), Some(versions.1))?;
    let local = ctx.publish(app, || {
        let root = root_bytes(&ctx.actor_key(app)?)?;
        ctx.writer(&root)?;
        let store = ctx.open(app)?;
        if store.authorization(session.actor_ptid(), &root)?.is_none() {
            // Absence of a local head cannot prove absence on Station.
            return Ok(None);
        }
        let grant = store.authorization(session.actor_ptid(), &root)?
            .and_then(|bundle| bundle.writer_grant).and_then(|grant| grant.statement).ok_or(INVALID)?;
        if grant.device_id != session.device_id() { return Err(WRITER.into()); }
        let head = store.head(session.actor_ptid())?;
        let pending = store.pending(session.actor_ptid(), &root)?;
        let pending_commands: Vec<_> = pending.iter().filter_map(|(command, event)| {
            command_output(command, event, false, session.station_peer_id()).ok()
        }).collect();
        Ok(Some(json!({ "sequence": head.sequence.to_string(), "event_hash": hex::encode(head.event_hash),
            "pending_submission": !pending.is_empty(), "pending_commands": pending_commands })))
    })?;
    if let Some(local) = local { return Ok(local); }
    let request = read_request(session.actor_ptid(), 0, 1);
    match ctx.request::<_, ReadFeedResponse>(app, READ, &[], Some(request.encode_to_vec())).await {
        Ok(response) => {
            let root = ctx.publish(app, || root_bytes(&ctx.actor_key(app)?))?;
            feed::verify_read_page(&request, &response, &root, None).map_err(|e| e.to_string())?;
            Err("FEED_SYNC_REQUIRED".into())
        }
        Err(error) if error == NOT_FOUND => ctx.publish(app, || {
            let key = ctx.actor_key(app)?;
            let genesis = feed::sign_genesis(FeedGenesisStatement {
                format_version: 1, actor_ptid: session.actor_ptid().into(),
                chain_id: feed::PUBLIC_CHAIN_ID.into(), actor_identity_public_key: root_bytes(&key)?.to_vec(),
            }, &key).map_err(|e| e.to_string())?;
            let head = feed::initial_head(&genesis).map_err(|e| e.to_string())?;
            Ok(json!({ "sequence": head.sequence.to_string(), "event_hash": hex::encode(head.event_hash),
                "pending_submission": false, "pending_commands": [] }))
        }),
        Err(error) => Err(error),
    }
}

pub(crate) struct PreparedPublicText {
    ctx: Context,
    input: WriteInput,
    expected_sequence: u64,
    expected_hash: Vec<u8>,
    post_id: String,
}

fn text_input(key: &str, text: &str) -> Result<(WriteInput, String), String> {
    use feed::content::social::v1::{create_post_request, Audience, CreatePostRequest, CreateTextPostRequest};
    if key.is_empty() || key.len() > 128 || key.trim() != key
        || text.trim().is_empty() || text.len() > 16 * 1024 || text.contains('\0')
    {
        return Err("FEED_INVALID".into());
    }
    // Same original publicOperationObjectId contract as the public UI:
    // SHA-256(command), unsigned big-endian prefix, positive signed-63 bits.
    let digest = Sha256::digest(key.as_bytes());
    let id = (u64::from_be_bytes(digest[..8].try_into().map_err(|_| INVALID)?) & i64::MAX as u64).max(1);
    let post_id = id.to_string();
    let content = CreatePostRequest {
        audience: Some(Audience { kind: 1, ..Default::default() }),
        content: Some(create_post_request::Content::Text(CreateTextPostRequest { text: text.into() })),
        ..Default::default()
    };
    let payload = FeedPayload { mutation: Some(feed_payload::Mutation::Post(FeedPostMutation {
        post_id: post_id.clone(), create_request: content.encode_to_vec(),
    })) };
    feed::validate_payload(FeedEventKind::PostCreated as i32, &payload).map_err(|e| e.to_string())?;
    Ok((WriteInput { command_id: key.into(), kind: FeedEventKind::PostCreated as i32,
        payload_b64: B64.encode(payload.encode_to_vec()) }, post_id))
}

pub(crate) fn prepare_agent_public_text<R: Runtime>(
    app: &AppHandle<R>, session: &AuthenticatedNativeSession, versions: (u64, u64),
    key: &str, text: &str, sequence: &str, hash: &str,
) -> Result<PreparedPublicText, String> {
    let expected_sequence = cursor(sequence)?;
    let expected_hash = hex::decode(hash).map_err(|_| INVALID)?;
    if hash.len() != 64 || hex::encode(&expected_hash) != hash { return Err(INVALID.into()); }
    let (input, post_id) = text_input(key, text)?;
    Ok(PreparedPublicText {
        ctx: Context::admit_at(app, &scope(session), Some(versions.0), Some(versions.1))?,
        input, expected_sequence, expected_hash, post_id,
    })
}

impl PreparedPublicText {
    pub(crate) async fn submit<R: Runtime>(
        self, app: &AppHandle<R>, admit: &mut impl FnMut() -> Result<(), String>,
    ) -> Result<Value, String> {
        let (bundle, root, previous) = stage_with_admission(
            app, &self.ctx, &self.input, Some((self.expected_sequence, &self.expected_hash)), admit,
        ).await?;
        let statement = bundle.events.first().and_then(|e| e.statement.as_ref()).ok_or(INVALID)?;
        let sequence = statement.sequence.to_string();
        let pending = command_output(&self.input.command_id, &bundle.events[0], false, self.ctx.session.station_peer_id())?;
        let acknowledgement = match submit_staged(
            app, &self.ctx, &self.input.command_id, bundle, root, previous,
        ).await {
            Ok(ack) => ack,
            Err(error) if error == "FEED_STATION_UNAVAILABLE" || error.starts_with("FEED_STATION_HTTP_") => {
                // Signing committed the original pending intent. Network
                // failure does not prove publication; original Social retry
                // owns this exact command, and the read tool confirms it later.
                self.ctx.publish(app, || Ok(()))?;
                let mut pending = pending;
                pending["error_code"] = error.into();
                return Ok(pending);
            }
            Err(error) => return Err(error),
        };
        if acknowledgement["state"] != "COMMITTED" { return Err("FEED_INVALID_RESPONSE".into()); }
        Ok(json!({ "actor_ptid": self.ctx.session.actor_ptid(), "command_id": self.input.command_id,
            "state": "COMMITTED", "post_id": self.post_id, "sequence": sequence,
            "public_post_ref": format!("oss://{}/post/{}", self.ctx.session.station_peer_id(), self.post_id),
            "duplicate": acknowledgement["duplicate"], "visibility": "public" }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_operation_is_exact_public_payload_with_stable_original_identity() {
        let (first, id) = text_input("tool:abc", "发布原文").unwrap();
        let (again, same_id) = text_input("tool:abc", "发布原文").unwrap();
        assert_eq!(id, same_id);
        assert_eq!(first.payload_b64, again.payload_b64);
        assert_ne!(first.payload_b64, text_input("tool:abc", "改变内容").unwrap().0.payload_b64);
        assert_ne!(id, text_input("tool:def", "发布原文").unwrap().1);
        assert!(feed::object_id(&id).is_ok());
        assert!(text_input("", "text").is_err());
        assert!(text_input("tool:abc", " ").is_err());
        assert!(text_input("tool:abc", &"文".repeat(6000)).is_err());
        assert!(text_input("tool:abc", "x\0y").is_err());
    }
}
