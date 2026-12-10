mod trust;
mod agent_action;
pub(crate) use agent_action::{
    agent_public_feed_ready, prepare_agent_public_text, read_agent_public_head, read_agent_public_command,
};

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use libp2p_identity::Keypair;
use prost::Message;
use serde::Deserialize;
use serde_json::{json, Value};
use social_feed_journal::PublicFeedStore;
use station_trust::feed_log::{self as feed, proto::*};
use tauri::{AppHandle, Manager, Runtime};
use zeroize::Zeroizing;

use crate::domain::crypto::identity_keys;
use crate::messaging::{engine::MobileMessagingEngine, lifecycle::MobileMessagingRuntime};
use crate::platform::{lifecycle_bridge::with_visible_generation, secure_storage::SecureStorage};
use crate::runtime::oauth::{
    session::current_authenticated_native_session, session::AuthenticatedNativeSession,
    OAuthCoordinator,
};
use crate::runtime::station_transport::execute_native_protobuf;
use crate::secure_content::proto::error::v1::ErrorResponse;

const READ: &str = "/api/v1/social/feed/read";
const SUBMIT: &str = "/api/v1/social/feed/events/submit";
const CHANGED: &str = "FEED_SESSION_CHANGED";
const INVALID: &str = "FEED_INVALID";
const WRITER: &str = "FEED_WRITER_NOT_AUTHORIZED";
const NOT_FOUND: &str = "FEED_NOT_FOUND";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FeedScope {
    station_peer_id: String,
    actor_ptid: String,
    device_id: String,
    session_id: String,
    lifecycle_generation: u64,
}

impl FeedScope {
    fn matches(&self, session: &AuthenticatedNativeSession) -> bool {
        self.station_peer_id == session.station_peer_id()
            && self.actor_ptid == session.actor_ptid()
            && self.device_id == session.device_id()
            && self.session_id == session.session_id()
            && self.lifecycle_generation == session.lifecycle_generation()
    }
}

struct Context {
    session: AuthenticatedNativeSession,
    engine: Arc<MobileMessagingEngine>,
    oauth_revision: u64,
    os_generation: u64,
}

impl Context {
    fn admit<R: Runtime>(app: &AppHandle<R>, scope: &FeedScope) -> Result<Self, String> {
        Self::admit_at(app, scope, None, None)
    }

    fn admit_at<R: Runtime>(
        app: &AppHandle<R>, scope: &FeedScope,
        oauth_revision: Option<u64>, os_generation: Option<u64>,
    ) -> Result<Self, String> {
        app.state::<OAuthCoordinator>().with_read_admission(
            oauth_revision,
            CHANGED.into(),
            |oauth_revision| {
                with_visible_generation(os_generation, CHANGED.into(), |os_generation| {
                    let session =
                        current_authenticated_native_session(&app.state::<SecureStorage>())
                            .map_err(|_| "FEED_AUTHENTICATION_REQUIRED")?;
                    if !scope.matches(&session) {
                        return Err(CHANGED.into());
                    }
                    let engine = app
                        .state::<MobileMessagingRuntime>()
                        .active_engine(session.station_peer_id(), session.actor_ptid())
                        .map_err(|_| "FEED_DEVICE_REQUIRED")?;
                    if engine.scope().station_origin != session.station_origin()
                        || engine.scope().device_id != session.device_id()
                    {
                        return Err(CHANGED.into());
                    }
                    Ok(Self {
                        session,
                        engine,
                        oauth_revision,
                        os_generation,
                    })
                })
            },
        )
    }

    fn publish<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        apply: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        app.state::<OAuthCoordinator>().with_read_admission(
            Some(self.oauth_revision),
            CHANGED.into(),
            |_| {
                with_visible_generation(Some(self.os_generation), CHANGED.into(), |_| {
                    let current =
                        current_authenticated_native_session(&app.state::<SecureStorage>())
                            .map_err(|_| CHANGED)?;
                    if current.device_id() != self.session.device_id()
                        || current.actor_ptid() != self.session.actor_ptid()
                        || current.session_id() != self.session.session_id()
                        || current.station_peer_id() != self.session.station_peer_id()
                        || current.station_origin() != self.session.station_origin()
                        || current.lifecycle_generation() != self.session.lifecycle_generation()
                        || current.access_token() != self.session.access_token()
                    {
                        return Err(CHANGED.into());
                    }
                    app.state::<MobileMessagingRuntime>().with_live_engine(
                        &self.engine,
                        CHANGED.into(),
                        apply,
                    )
                })
            },
        )
    }

    async fn request<R: Runtime, T: Message + Default>(
        &self,
        app: &AppHandle<R>,
        path: &'static str,
        query: &[(&str, &str)],
        body: Option<Vec<u8>>,
    ) -> Result<T, String> {
        self.publish(app, || Ok(()))?;
        let result = execute_native_protobuf(&self.session, path, query, body).await;
        self.publish(app, || Ok(()))?;
        let result = result.map_err(|_| "FEED_STATION_UNAVAILABLE")?;
        let media = result
            .content_type
            .split(';')
            .next()
            .unwrap_or_default()
            .trim();
        let proto = matches!(media, "application/protobuf" | "application/x-protobuf");
        if !(200..300).contains(&result.status) {
            return Err(
                match (
                    result.status,
                    proto
                        .then(|| ErrorResponse::decode(result.body_bytes.as_slice()).ok())
                        .flatten()
                        .as_ref()
                        .map(|e| e.message.as_str()),
                ) {
                    (404, Some("feed not found")) if path == READ => NOT_FOUND.into(),
                    (401, Some(WRITER)) => WRITER.into(),
                    (409, Some("FEED_FORK_DETECTED")) => "FEED_FORK_DETECTED".into(),
                    (409, Some("FEED_ROLLBACK")) => "FEED_ROLLBACK".into(),
                    (status, _) => format!("FEED_STATION_HTTP_{status}"),
                },
            );
        }
        if !proto {
            return Err("FEED_INVALID_RESPONSE".into());
        }
        T::decode(result.body_bytes.as_slice()).map_err(|_| "FEED_INVALID_RESPONSE".into())
    }

    fn open<R: Runtime>(&self, app: &AppHandle<R>) -> Result<PublicFeedStore, String> {
        let directory = app
            .path()
            .app_data_dir()
            .map_err(|_| "FEED_STORAGE_UNAVAILABLE")?
            .join("social")
            .join("public-feed");
        std::fs::create_dir_all(&directory).map_err(|_| "FEED_STORAGE_UNAVAILABLE")?;
        let profile = self.engine.profile_id();
        let key = super::load_or_create_database_key(
            &app.state::<SecureStorage>(),
            "social.public-feed.v1.sqlcipher",
            profile,
        )?;
        let connection = rusqlite::Connection::open(directory.join(format!("{profile}.sqlite3")))
            .map_err(|_| "FEED_STORAGE_UNAVAILABLE")?;
        let encoded = Zeroizing::new(format!("x'{}'", hex::encode(key.as_slice())));
        connection
            .pragma_update(None, "key", encoded.as_str())
            .map_err(|_| "FEED_STORAGE_UNAVAILABLE")?;
        PublicFeedStore::from_connection(connection)
    }

    fn actor_key<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Keypair, String> {
        let actor = self.session.actor_ptid();
        let identity = identity_keys::existing_identity(
            &app.state::<SecureStorage>(),
            &format!("{}|{actor}", self.session.station_peer_id()),
            actor,
        )
        .map_err(|_| "FEED_IDENTITY_REQUIRED")?
        .ok_or("FEED_IDENTITY_REQUIRED")?;
        let seed = Zeroizing::new(identity.signing_key.to_bytes());
        Keypair::ed25519_from_bytes(*seed).map_err(|_| "FEED_IDENTITY_REQUIRED".into())
    }

    fn writer(&self, root: &[u8]) -> Result<(String, Keypair), String> {
        let (enrollment, device) = self
            .engine
            .store()
            .active_device_signing_identity()
            .map_err(|_| "FEED_DEVICE_REQUIRED")?;
        let cert = enrollment.certificate;
        let endpoint = cert.device.as_ref().ok_or("FEED_DEVICE_REQUIRED")?;
        if cert.actor_identity_public_key != root
            || endpoint.actor.as_ref().map(|a| a.ptid.as_str()) != Some(self.session.actor_ptid())
            || endpoint.device_id != self.session.device_id()
        {
            return Err(WRITER.into());
        }
        let seed = Zeroizing::new(device.seed_bytes());
        let key = Keypair::ed25519_from_bytes(*seed).map_err(|_| "FEED_DEVICE_REQUIRED")?;
        Ok((cert.signing_key_id, key))
    }
}

pub(super) fn now_ms() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| INVALID)?
        .as_millis()
        .try_into()
        .map_err(|_| INVALID.into())
}

fn root_bytes(key: &Keypair) -> Result<[u8; 32], String> {
    Ok(key
        .public()
        .try_into_ed25519()
        .map_err(|_| INVALID)?
        .to_bytes())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct WriteInput {
    command_id: String,
    kind: i32,
    payload_b64: String,
}

fn read_request(actor: &str, after_sequence: u64, limit: u32) -> ReadFeedRequest {
    ReadFeedRequest {
        actor_ptid: actor.into(),
        chain_id: feed::PUBLIC_CHAIN_ID.into(),
        after_sequence,
        limit,
        ..Default::default()
    }
}

// Ask the original owner before issuing a first grant. If another device
// already owns the chain, no local intent is staged; Station still arbitrates
// simultaneous first writers. A missing local journal never resets a live chain.
async fn stage<R: Runtime>(
    app: &AppHandle<R>,
    ctx: &Context,
    input: &WriteInput,
) -> Result<(FeedBundle, [u8; 32], FeedHead), String> {
    stage_with_admission(app, ctx, input, None, &mut || Ok(())).await
}

async fn stage_with_admission<R: Runtime>(
    app: &AppHandle<R>, ctx: &Context, input: &WriteInput,
    expected: Option<(u64, &[u8])>, admit: &mut impl FnMut() -> Result<(), String>,
) -> Result<(FeedBundle, [u8; 32], FeedHead), String> {
    if input.payload_b64.len() > feed::MAX_FEED_BYTES * 2 {
        return Err(INVALID.into());
    }
    let payload: FeedPayload =
        feed::decode_canonical(&B64.decode(&input.payload_b64).map_err(|_| INVALID)?)
            .map_err(|error| error.to_string())?;
    let actor = ctx.session.actor_ptid();
    let (root, key_id, needs_probe) = ctx.publish(app, || {
        let root = root_bytes(&ctx.actor_key(app)?)?;
        let (key_id, _) = ctx.writer(&root)?;
        Ok((
            root,
            key_id,
            ctx.open(app)?.authorization(actor, &root)?.is_none(),
        ))
    })?;
    if needs_probe {
        let request = read_request(actor, 0, 1);
        match ctx
            .request::<_, ReadFeedResponse>(app, READ, &[], Some(request.encode_to_vec()))
            .await
        {
            Ok(response) => {
                feed::verify_read_page(&request, &response, &root, None)
                    .map_err(|e| e.to_string())?;
                let grant = response
                    .bundle
                    .and_then(|b| b.writer_grant)
                    .and_then(|g| g.statement)
                    .ok_or(INVALID)?;
                return Err(if grant.device_id == ctx.session.device_id()
                    && grant.signing_key_id == key_id
                {
                    "FEED_SYNC_REQUIRED"
                } else {
                    WRITER
                }
                .into());
            }
            Err(error) if error == NOT_FOUND => {}
            Err(error) => return Err(error),
        }
    }
    ctx.publish(app, || {
        let identity = ctx.actor_key(app)?;
        if root_bytes(&identity)? != root {
            return Err(CHANGED.into());
        }
        let (current_key_id, writer) = ctx.writer(&root)?;
        if current_key_id != key_id {
            return Err(CHANGED.into());
        }
        let mut store = ctx.open(app)?;
        store.authorize_writer(
            actor,
            ctx.session.station_peer_id(),
            ctx.session.device_id(),
            &key_id,
            &identity,
            &writer,
        )?;
        let bundle = store.stage_with_admission(
            actor,
            &root,
            &input.command_id,
            input.kind,
            &payload,
            now_ms()?,
            &writer,
            expected,
            admit,
        )?;
        Ok((bundle, root, store.head(actor)?))
    })
}

#[tauri::command]
pub(crate) async fn social_public_feed_prepare<R: Runtime>(
    app: AppHandle<R>,
    scope: FeedScope,
    input: WriteInput,
) -> Result<Value, String> {
    let ctx = Context::admit(&app, &scope)?;
    let (bundle, _, _) = stage(&app, &ctx, &input).await?;
    Ok(
        json!({"commandId": input.command_id, "state": "PENDING_SUBMISSION", "bundleB64": B64.encode(bundle.encode_to_vec())}),
    )
}

#[tauri::command]
pub(crate) async fn social_public_feed_status<R: Runtime>(
    app: AppHandle<R>,
    scope: FeedScope,
) -> Result<Value, String> {
    let ctx = Context::admit(&app, &scope)?;
    ctx.publish(&app, || {
        let actor = ctx.session.actor_ptid();
        let root = root_bytes(&ctx.actor_key(&app)?)?;
        let store = ctx.open(&app)?;
        if store.authorization(actor, &root)?.is_none() {
            return Ok(json!({"state": "NOT_INITIALIZED", "pending": []}));
        }
        let pending: Vec<_> = store
            .pending(actor, &root)?
            .into_iter()
            .map(|(command, event)| {
                json!({"commandId": command, "kind": event.statement.as_ref().map(|s| s.kind),
                "payloadB64": B64.encode(event.payload)})
            })
            .collect();
        Ok(json!({"pending": pending, "sequence": store.head(actor)?.sequence.to_string()}))
    })
}

#[tauri::command]
pub(crate) async fn social_public_feed_submit<R: Runtime>(
    app: AppHandle<R>,
    scope: FeedScope,
    input: WriteInput,
) -> Result<Value, String> {
    let ctx = Context::admit(&app, &scope)?;
    let (bundle, root, previous) = stage(&app, &ctx, &input).await?;
    submit_staged(&app, &ctx, &input.command_id, bundle, root, previous).await
}

async fn submit_staged<R: Runtime>(
    app: &AppHandle<R>, ctx: &Context, command_id: &str,
    bundle: FeedBundle, root: [u8; 32], previous: FeedHead,
) -> Result<Value, String> {
    let actor = ctx.session.actor_ptid();
    let event = bundle.events.first().ok_or(INVALID)?;
    let sequence = event.statement.as_ref().ok_or(INVALID)?.sequence;
    let (ack, duplicate) = if sequence <= previous.sequence {
        (previous, true)
    } else {
        // A retained command may already have committed. Read and verify its
        // exact successor first; a network failure never releases the sequence.
        let read = read_request(actor, previous.sequence, 1);
        let confirmed = match ctx
            .request::<_, ReadFeedResponse>(app, READ, &[], Some(read.encode_to_vec()))
            .await
        {
            Ok(response) => {
                let page = response.bundle.as_ref().ok_or(INVALID)?;
                if page.genesis != bundle.genesis || page.writer_grant != bundle.writer_grant {
                    return Err(WRITER.into());
                }
                let head = feed::verify_read_page(&read, &response, &root, Some(&previous))
                    .map_err(|error| error.to_string())?;
                match page.events.as_slice() {
                    [] => None,
                    [observed] if observed == event && !response.has_more => Some(head),
                    _ => return Err("FEED_FORK_DETECTED".into()),
                }
            }
            Err(error) if error == NOT_FOUND && previous.sequence == 0 => None,
            Err(error) => return Err(error),
        };
        if let Some(head) = confirmed {
            (head, true)
        } else {
            let response: SubmitFeedEventResponse = ctx
                .request(
                    app,
                    SUBMIT,
                    &[],
                    Some(
                        SubmitFeedEventRequest {
                            bundle: Some(bundle.clone()),
                        }
                        .encode_to_vec(),
                    ),
                )
                .await?;
            (response.head.ok_or(INVALID)?, response.duplicate)
        }
    };
    ctx.publish(app, || {
        if root_bytes(&ctx.actor_key(app)?)? != root { return Err(CHANGED.into()); }
        let (key_id, writer) = ctx.writer(&root)?;
        let grant = bundle.writer_grant.as_ref().and_then(|g| g.statement.as_ref()).ok_or(INVALID)?;
        if key_id != grant.signing_key_id || root_bytes(&writer)?.as_slice() != grant.device_public_key.as_slice() {
            return Err(CHANGED.into());
        }
        ctx.open(app)?.confirm(actor, &root, command_id, &ack)?;
        Ok(json!({"commandId": command_id, "state": "COMMITTED", "duplicate": duplicate,
            "bundleB64": B64.encode(bundle.encode_to_vec()), "homeStationPeerId": ctx.session.station_peer_id()}))
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReadInput {
    actor_ptid: String,
    // Route using the canonical Actor owner, not the unsigned renderer handle.
    #[serde(default, rename = "federated_handle")]
    _federated_handle: String,
    limit: u32,
    after_sequence: String,
    after_thread_cursor: String,
}

fn cursor(value: &str) -> Result<u64, String> {
    let parsed = value.parse::<u64>().map_err(|_| INVALID)?;
    if parsed.to_string() != value {
        return Err(INVALID.into());
    }
    Ok(parsed)
}

#[tauri::command]
pub(crate) async fn social_public_feed_read<R: Runtime>(
    app: AppHandle<R>,
    scope: FeedScope,
    input: ReadInput,
) -> Result<Value, String> {
    use std::collections::BTreeMap;
    let after = cursor(&input.after_sequence)?;
    let after_thread = cursor(&input.after_thread_cursor)?;
    if input.limit == 0
        || input.limit > 64
        || input.actor_ptid.is_empty()
        || input.actor_ptid.len() > 256
    {
        return Err(INVALID.into());
    }
    let ctx = Context::admit(&app, &scope)?;
    let actor = input.actor_ptid;
    let (home, root) = trust::actor_root(&app, &ctx, &actor).await?;
    let request = ctx.publish(&app, || {
        let mut store = ctx.open(&app)?;
        store.pin_actor(&actor, &home, &root)?;
        let mut request = read_request(
            &actor,
            store
                .remote_head(&actor, &root, &home)?
                .map_or(0, |h| h.sequence),
            input.limit,
        );
        request.include_thread = true;
        request.after_thread_cursor = store.thread_cursor(&actor)?;
        Ok(request)
    })?;
    let response: ReadFeedResponse = ctx
        .request(&app, READ, &[], Some(request.encode_to_vec()))
        .await?;
    if response.thread_entries.len() > 32 {
        return Err(INVALID.into());
    }
    let mut authors = BTreeMap::from([(actor.clone(), (home.clone(), root.clone()))]);
    for entry in &response.thread_entries {
        let ptid = &entry
            .receipt
            .as_ref()
            .and_then(|r| r.event.as_ref())
            .and_then(|e| e.statement.as_ref())
            .ok_or(INVALID)?
            .actor_ptid;
        if !authors.contains_key(ptid) {
            authors.insert(ptid.clone(), trust::actor_root(&app, &ctx, ptid).await?);
        }
        if authors.get(ptid).ok_or(INVALID)?.0 != entry.interaction_home_station {
            return Err(WRITER.into());
        }
    }
    ctx.publish(&app, || {
        let mut store = ctx.open(&app)?;
        let mut roots = BTreeMap::new();
        for (ptid, (author_home, author_root)) in authors {
            store.pin_actor(&ptid, &author_home, &author_root)?;
            roots.insert(ptid, author_root);
        }
        let head = store.import_remote_page(&request, &response, &root, &home, &roots)?;
        let (page, page_head) = store.remote_page(&actor, &root, &home, after, input.limit)?;
        let threads = store.thread_page(&actor, after_thread)?;
        let next_thread = threads.last().map_or(after_thread, |e| e.cursor);
        let thread_cursor = store.thread_cursor(&actor)?;
        Ok(json!({"actorPtid": actor, "homeStationPeerId": home, "state": "VERIFIED",
            "bundleB64": B64.encode(page.bundle.ok_or(INVALID)?.encode_to_vec()),
            "sequence": head.sequence.to_string(), "nextSequence": page_head.sequence.to_string(),
            "threadEntriesB64": threads.iter().map(|e| B64.encode(e.encode_to_vec())).collect::<Vec<_>>(),
            "nextThreadCursor": next_thread.to_string(), "threadCursor": thread_cursor.to_string(),
            "threadHasMore": next_thread < thread_cursor || response.thread_has_more,
            "hasMore": page.has_more || response.has_more}))
    })
}
