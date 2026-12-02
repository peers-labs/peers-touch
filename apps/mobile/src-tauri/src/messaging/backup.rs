use std::sync::Arc;

use messaging_core::proto::recovery::{
    ReadRecoveryHeadRequest, RecoveryHead, StoreRecoveryRevisionResponse,
};
use messaging_core::recovery::{
    commit::{PendingRevision, RevisionScope},
    generate_recovery_phrase, sqlite,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};
use ulid::Ulid;

use crate::error::{MobileError, MobileResult};
use crate::platform::{
    lifecycle_bridge::with_visible_generation, secure_input::confirm_new_backup_phrase,
    secure_storage::SecureStorage,
};
use crate::runtime::oauth::{
    session::{current_authenticated_native_session, AuthenticatedNativeSession},
    OAuthCoordinator,
};
use crate::secure_content::{
    proto::secure_content::v1::ContentPreKeyKind, transport::NativeSocialTransport,
};
use crate::secure_content::store::PrivateSocialStore;
use crate::social::MobilePrivateSocialRuntime;

use super::{
    engine::MobileMessagingEngine,
    lifecycle::MobileMessagingRuntime,
    transport::{get_proto, post_proto_bytes, StationTransportError},
};

const CHANGED: &str = "backup account, device or app visibility changed";

// Activation owns the current Native session fence. Keep the pending upload
// until publication and live inventory settle, even after this idempotent handoff.
pub(crate) fn handoff_confirmed_backup(
    engine: &MobileMessagingEngine,
    session: &AuthenticatedNativeSession,
    keyring: &PrivateSocialStore,
) -> Result<(), String> {
    let scope = RevisionScope {
        station_peer_id: session.station_peer_id(),
        actor_ptid: session.actor_ptid(),
        device_id: session.device_id(),
    };
    let confirmed = engine.store().with_transaction(|tx| {
        Ok(sqlite::pending_revision_status(tx, scope)?
            .is_some_and(|pending| pending.receipt_verified))
    })?;
    if !confirmed {
        return Ok(());
    }
    let head = get_proto(
        session.station_origin(),
        session.access_token(),
        session.device_id(),
        "/recovery/head",
        &ReadRecoveryHeadRequest {},
    )
    .map_err(|error| error.to_string())?;
    engine.store().with_transaction(|tx| {
        install_confirmed_backup(tx, scope, &head, |pending| {
            keyring.store_recovery_master_for_revision(
                session.actor_ptid(),
                pending.epoch(),
                pending.master().as_bytes(),
                Some(pending.revision_id()),
            )
        })
    })
}

fn install_confirmed_backup(
    tx: &rusqlite::Transaction<'_>,
    scope: RevisionScope<'_>,
    head: &RecoveryHead,
    install: impl FnOnce(&PendingRevision) -> Result<(), String>,
) -> Result<(), String> {
    let Some(status) = sqlite::pending_revision_status(tx, scope)? else {
        return Ok(());
    };
    if !status.receipt_verified {
        return Ok(());
    }
    let pending = sqlite::pending_revision(tx, scope)?
        .ok_or("confirmed backup reservation is missing")?;
    if pending.revision_id() != status.revision_id || pending.epoch() != status.epoch {
        return Err("confirmed backup reservation identity changed".into());
    }
    if !pending.is_current(head) {
        return Ok(());
    }
    install(&pending)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupInput {
    station_peer_id: String,
    actor_ptid: String,
    device_id: String,
    session_id: String,
    lifecycle_generation: u64,
    #[serde(default)]
    retry_pending: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    state: &'static str,
    revision_id: Option<String>,
    recovery_epoch: Option<u64>,
}

impl BackupStatus {
    fn for_revision(state: &'static str, pending: &PendingRevision) -> Self {
        Self {
            state,
            revision_id: Some(pending.revision_id().to_string()),
            recovery_epoch: Some(pending.epoch()),
        }
    }
}

struct BackupContext {
    session: AuthenticatedNativeSession,
    engine: Arc<MobileMessagingEngine>,
    oauth_revision: u64,
    os_generation: u64,
}

#[tauri::command]
pub fn messaging_backup_status<R: Runtime>(
    app: AppHandle<R>,
    input: BackupInput,
) -> MobileResult<BackupStatus> {
    let context = BackupContext::admit(&app, &input).map_err(MobileError::messaging)?;
    let pending = context
        .current(&app, || {
            context
                .engine
                .store()
                .with_transaction(|tx| sqlite::pending_revision_status(tx, context.scope()))
        })
        .map_err(MobileError::messaging)?;
    Ok(match pending {
        Some(pending) => BackupStatus {
            state: if pending.receipt_verified {
                "pending_keys"
            } else {
                "pending_confirmation"
            },
            revision_id: Some(pending.revision_id),
            recovery_epoch: Some(pending.epoch),
        },
        None => BackupStatus {
            state: "no_pending_revision",
            revision_id: None,
            recovery_epoch: None,
        },
    })
}

impl BackupContext {
    fn admit<R: Runtime>(app: &AppHandle<R>, input: &BackupInput) -> Result<Self, String> {
        app.state::<OAuthCoordinator>().with_read_admission(
            None,
            CHANGED.into(),
            |oauth_revision| {
                with_visible_generation(None, CHANGED.into(), |os_generation| {
                    let session =
                        current_authenticated_native_session(&app.state::<SecureStorage>())
                            .map_err(|_| CHANGED)?;
                    if input.station_peer_id != session.station_peer_id()
                        || input.actor_ptid != session.actor_ptid()
                        || input.device_id != session.device_id()
                        || input.session_id != session.session_id()
                        || input.lifecycle_generation != session.lifecycle_generation()
                    {
                        return Err(CHANGED.into());
                    }
                    let engine = app
                        .state::<MobileMessagingRuntime>()
                        .active_engine(session.station_peer_id(), session.actor_ptid())
                        .map_err(|error| error.to_string())?;
                    if engine.scope().device_id != session.device_id()
                        || engine.scope().station_origin != session.station_origin()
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

    fn current<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        app.state::<OAuthCoordinator>().with_read_admission(
            Some(self.oauth_revision),
            CHANGED.into(),
            |_| {
                with_visible_generation(Some(self.os_generation), CHANGED.into(), |_| {
                    let session =
                        current_authenticated_native_session(&app.state::<SecureStorage>())
                            .map_err(|_| CHANGED)?;
                    if session.lifecycle_generation() != self.session.lifecycle_generation()
                        || session.session_id() != self.session.session_id()
                        || session.device_id() != self.session.device_id()
                        || session.actor_ptid() != self.session.actor_ptid()
                        || session.station_peer_id() != self.session.station_peer_id()
                        || session.station_origin() != self.session.station_origin()
                        || session.access_token() != self.session.access_token()
                    {
                        return Err(CHANGED.into());
                    }
                    app.state::<MobileMessagingRuntime>().with_live_engine(
                        &self.engine,
                        CHANGED.into(),
                        operation,
                    )
                })
            },
        )
    }

    fn scope(&self) -> RevisionScope<'_> {
        RevisionScope {
            station_peer_id: self.session.station_peer_id(),
            actor_ptid: self.session.actor_ptid(),
            device_id: self.session.device_id(),
        }
    }

    fn head(&self) -> Result<RecoveryHead, String> {
        get_proto(
            self.session.station_origin(),
            self.session.access_token(),
            self.session.device_id(),
            "/recovery/head",
            &ReadRecoveryHeadRequest {},
        )
        .map_err(|error| error.to_string())
    }

    fn pending<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Option<PendingRevision>, String> {
        self.current(app, || {
            self.engine
                .store()
                .with_transaction(|tx| sqlite::pending_revision(tx, self.scope()))
        })
    }

    fn finish<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        pending: &PendingRevision,
    ) -> Result<(), String> {
        self.current(app, || {
            self.engine.store().with_transaction(|tx| {
                sqlite::finish_revision(tx, self.scope(), pending.revision_id())
            })
        })
    }

    fn submit<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        pending: PendingRevision,
    ) -> Result<BackupStatus, String> {
        self.current(app, || Ok(()))?;
        let response = post_proto_bytes::<StoreRecoveryRevisionResponse>(
            self.session.station_origin(),
            self.session.access_token(),
            self.session.device_id(),
            "/recovery/revision",
            pending.bytes().to_vec(),
            "messaging.recovery.submit",
        );
        self.current(app, || Ok(()))?;
        match response {
            Ok(receipt) if pending.verify_receipt(&receipt).is_ok() => {
                if !self.current(app, || {
                    self.engine.store().with_transaction(|tx| {
                        sqlite::confirm_revision_receipt(tx, self.scope(), &pending, &receipt)
                    })
                })? {
                    return Err("backup operation is no longer pending".into());
                }
            }
            Err(StationTransportError::HttpStatus { status: 409, .. }) => {
                if self.head().is_ok_and(|head| pending.is_superseded(&head)) {
                    self.finish(app, &pending)?;
                    return Ok(BackupStatus::for_revision("superseded", &pending));
                }
                return Ok(BackupStatus::for_revision("pending_confirmation", &pending));
            }
            _ => return Ok(BackupStatus::for_revision("pending_confirmation", &pending)),
        }
        match self.head() {
            Ok(head) if pending.is_current(&head) => {}
            Ok(head) if pending.is_superseded(&head) => {
                self.finish(app, &pending)?;
                return Ok(BackupStatus::for_revision("superseded", &pending));
            }
            _ => return Ok(BackupStatus::for_revision("pending_confirmation", &pending)),
        }
        let social = app.state::<MobilePrivateSocialRuntime>();
        let Ok((keyring, session, generation)) = social.backup_keyring(&self.session) else {
            self.current(app, || Ok(()))?;
            return Ok(BackupStatus::for_revision("pending_keys", &pending));
        };
        self.current(app, || {
            keyring.ensure_session_generation(generation)?;
            keyring.store_recovery_master_for_revision(
                self.session.actor_ptid(),
                pending.epoch(),
                pending.master().as_bytes(),
                Some(pending.revision_id()),
            )
        })?;
        if social.wake_backup_prekeys(&session, generation).is_err() {
            self.current(app, || Ok(()))?;
            return Ok(BackupStatus::for_revision("pending_keys", &pending));
        }
        let ready = NativeSocialTransport::new(session).is_ok_and(|transport| {
            transport
                .inventory(ContentPreKeyKind::ContentPrekeyKindActorRecovery)
                .is_ok_and(|inventory| {
                    inventory.current_epoch == pending.epoch() && inventory.available > 0
                })
        }) && self.head().is_ok_and(|head| pending.is_current(&head));
        self.current(app, || Ok(()))?;
        if ready {
            self.finish(app, &pending)?;
        }
        Ok(BackupStatus::for_revision(
            if ready { "ready" } else { "pending_keys" },
            &pending,
        ))
    }
}

#[tauri::command]
pub async fn messaging_create_or_retry_backup<R: Runtime>(
    app: AppHandle<R>,
    input: BackupInput,
) -> MobileResult<BackupStatus> {
    run_backup(app, input, Confirmation::NativePrompt).await
}

enum Confirmation {
    NativePrompt,
    #[cfg(feature = "acceptance-harness")]
    AcceptanceFixture,
}

async fn run_backup<R: Runtime>(
    app: AppHandle<R>,
    input: BackupInput,
    confirmation: Confirmation,
) -> MobileResult<BackupStatus> {
    let context = Arc::new(BackupContext::admit(&app, &input).map_err(MobileError::messaging)?);
    let worker_app = app.clone();
    let worker_context = context.clone();
    let pending = tauri::async_runtime::spawn_blocking(move || worker_context.pending(&worker_app))
        .await
        .map_err(|_| MobileError::messaging("backup worker did not complete"))?
        .map_err(MobileError::messaging)?;
    if input.retry_pending && pending.is_none() {
        return Ok(BackupStatus {
            state: "no_pending_revision",
            revision_id: None,
            recovery_epoch: None,
        });
    }
    if let Some(existing) = pending.as_ref().filter(|_| !input.retry_pending) {
        return Ok(BackupStatus::for_revision("pending_confirmation", existing));
    }
    let prepared = if pending.is_none() {
        let worker_context = context.clone();
        let head = tauri::async_runtime::spawn_blocking(move || worker_context.head())
            .await
            .map_err(|_| MobileError::messaging("backup worker did not complete"))?
            .map_err(MobileError::messaging)?;
        #[cfg(feature = "acceptance-harness")]
        if matches!(confirmation, Confirmation::AcceptanceFixture) && !head.revision_id.is_empty() {
            return Err(MobileError::messaging(
                "Acceptance fixture cannot replace an existing backup",
            ));
        }
        if messaging_core::recovery::next_commit_epoch(
            &head.revision_id,
            head.recovery_epoch,
            head.writes_blocked,
        )
        .is_none()
        {
            return Err(MobileError::coded(
                "MOBILE_BACKUP_HEAD_BLOCKED",
                "Station cannot create a new backup; existing backup remains readable",
            ));
        }
        context
            .current(&app, || Ok(()))
            .map_err(MobileError::messaging)?;
        let phrase = generate_recovery_phrase().map_err(MobileError::messaging)?;
        match confirmation {
            Confirmation::NativePrompt => {
                confirm_new_backup_phrase(&app, context.session.lifecycle_generation(), &phrase).await?;
            }
            #[cfg(feature = "acceptance-harness")]
            Confirmation::AcceptanceFixture => {
                crate::platform::secure_input::confirm_backup_fixture(&phrase)?;
            }
        }
        Some((phrase, head))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let pending = match (pending, prepared) {
            (Some(pending), _) => pending,
            (None, Some((phrase, head))) => {
                let archive = context.current(&app, || context.engine.recovery_snapshot())?;
                let pending = PendingRevision::prepare(
                    context.scope(),
                    head,
                    &phrase,
                    &Ulid::new().to_string(),
                    super::engine::now_unix_ms(),
                    &archive,
                )?;
                let reserved = context.current(&app, || {
                    context.engine.store().with_transaction(|tx| {
                        sqlite::reserve_revision(tx, context.scope(), &pending)
                    })
                })?;
                if !reserved {
                    return Err("another backup is awaiting confirmation".into());
                }
                pending
            }
            _ => return Err("backup confirmation is missing".into()),
        };
        context.submit(&app, pending)
    })
    .await
    .map_err(|_| MobileError::messaging("backup worker did not complete"))?
    .map_err(MobileError::messaging)
}

#[cfg(feature = "acceptance-harness")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFixtureInventory {
    revision_id: String,
    recovery_epoch: u64,
    endpoint_prekeys_available: u32,
    recovery_prekeys_available: u32,
}

#[cfg(feature = "acceptance-harness")]
impl BackupContext {
    fn fixture_committed_head<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Option<RecoveryHead>, String> {
        let head = self.head()?;
        if head.revision_id.is_empty() || head.recovery_epoch == 0 || head.writes_blocked {
            return Ok(None);
        }
        let (keyring, _, generation) = app
            .state::<MobilePrivateSocialRuntime>()
            .backup_keyring(&self.session)?;
        let bound = self.current(app, || {
            keyring.ensure_session_generation(generation)?;
            keyring.latest_recovery_publication(self.session.actor_ptid())
        })?;
        Ok((bound == Some((head.recovery_epoch, head.revision_id.clone()))).then_some(head))
    }

    fn fixture_inventory<R: Runtime>(
        &self,
        app: &AppHandle<R>,
    ) -> Result<Option<BackupFixtureInventory>, String> {
        let Some(head) = self.fixture_committed_head(app)? else {
            return Ok(None);
        };
        let (keyring, session, generation) = app
            .state::<MobilePrivateSocialRuntime>()
            .backup_keyring(&self.session)?;
        let transport = NativeSocialTransport::new(session)?;
        let endpoint = transport
            .inventory(ContentPreKeyKind::ContentPrekeyKindEndpoint)
            .map_err(|error| error.to_string())?;
        let recovery = transport
            .inventory(ContentPreKeyKind::ContentPrekeyKindActorRecovery)
            .map_err(|error| error.to_string())?;
        if self.head()? != head
            || endpoint.available == 0
            || recovery.available == 0
            || recovery.current_epoch != head.recovery_epoch
        {
            return Ok(None);
        }
        self.current(app, || keyring.ensure_session_generation(generation))?;
        Ok(Some(BackupFixtureInventory {
            revision_id: head.revision_id,
            recovery_epoch: head.recovery_epoch,
            endpoint_prekeys_available: endpoint.available,
            recovery_prekeys_available: recovery.available,
        }))
    }
}

#[cfg(feature = "acceptance-harness")]
#[tauri::command]
pub async fn messaging_acceptance_prepare_backup<R: Runtime>(
    app: AppHandle<R>,
    mut input: BackupInput,
) -> MobileResult<BackupStatus> {
    crate::commands::build_identity::read_embedded_build_identity()?;
    let context = BackupContext::admit(&app, &input).map_err(MobileError::messaging)?;
    let worker_app = app.clone();
    let (pending, existing) = tauri::async_runtime::spawn_blocking(move || {
        let pending = context.pending(&worker_app)?.is_some();
        let existing = if !pending {
            if let Some(head) = context.fixture_committed_head(&worker_app)? {
                let social = worker_app.state::<MobilePrivateSocialRuntime>();
                let (_, session, generation) = social.backup_keyring(&context.session)?;
                let ready = social.wake_backup_prekeys(&session, generation).is_ok()
                    && context.fixture_inventory(&worker_app)?.is_some_and(|inventory| {
                        inventory.revision_id == head.revision_id
                            && inventory.recovery_epoch == head.recovery_epoch
                    });
                context.current(&worker_app, || Ok(()))?;
                Some(BackupStatus {
                    state: if ready { "ready" } else { "pending_keys" },
                    revision_id: Some(head.revision_id),
                    recovery_epoch: Some(head.recovery_epoch),
                })
            } else {
                None
            }
        } else {
            None
        };
        Ok::<_, String>((pending, existing))
    })
    .await
    .map_err(|_| MobileError::messaging("backup fixture worker did not complete"))?
    .map_err(MobileError::messaging)?;
    if let Some(existing) = existing {
        return Ok(existing);
    }
    input.retry_pending = pending;
    run_backup(app, input, Confirmation::AcceptanceFixture).await
}

#[cfg(feature = "acceptance-harness")]
#[tauri::command]
pub async fn messaging_acceptance_backup_inventory<R: Runtime>(
    app: AppHandle<R>,
    input: BackupInput,
) -> MobileResult<Option<BackupFixtureInventory>> {
    crate::commands::build_identity::read_embedded_build_identity()?;
    let context = BackupContext::admit(&app, &input).map_err(MobileError::messaging)?;
    tauri::async_runtime::spawn_blocking(move || context.fixture_inventory(&app))
        .await
        .map_err(|_| MobileError::messaging("backup fixture inventory worker did not complete"))?
        .map_err(MobileError::messaging)
}

#[cfg(test)]
mod tests {
    use super::*;
    use messaging_core::proto::recovery::StoreRecoveryRevisionRequest;
    use messaging_core::recovery::MessagingRecoveryArchive;
    use messaging_core::store::MESSAGING_SCHEMA_SQL;
    use prost::Message;

    #[test]
    fn confirmed_backup_handoff_requires_current_receipt_and_retains_retry() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(MESSAGING_SCHEMA_SQL).unwrap();
        let archive = MessagingRecoveryArchive {
            ptid: "ptid:alice".into(),
            actor_identity_seed: [7; 32],
            actor_profile_version: 1,
            conversations: vec![], messages: vec![], authority_heads: vec![],
            attachments: vec![], retention_floors: vec![],
            redaction_tombstones: vec![], trust: vec![],
        };
        let scope = RevisionScope {
            station_peer_id: "home", actor_ptid: &archive.ptid, device_id: "device-a",
        };
        let phrase = generate_recovery_phrase().unwrap();
        let pending = PendingRevision::prepare(
            scope, RecoveryHead::default(), &phrase, "backup-a", 1_000, &archive,
        ).unwrap();
        let head = RecoveryHead {
            revision_id: "backup-a".into(), recovery_epoch: 1, writes_blocked: false,
        };
        let tx = db.transaction().unwrap();
        assert!(sqlite::reserve_revision(&tx, scope, &pending).unwrap());
        install_confirmed_backup(&tx, scope, &head, |_| panic!("unverified receipt installed")).unwrap();
        let request = StoreRecoveryRevisionRequest::decode(pending.bytes()).unwrap();
        let receipt = StoreRecoveryRevisionResponse {
            revision_id: request.revision_id, recovery_epoch: request.recovery_epoch,
            encrypted_archive_sha256: request.encrypted_archive_sha256,
            created_at: Some(prost_types::Timestamp { seconds: 1, nanos: 0 }),
            exact_replay: true,
        };
        assert!(sqlite::confirm_revision_receipt(&tx, scope, &pending, &receipt).unwrap());
        install_confirmed_backup(
            &tx, RevisionScope { device_id: "another-device", ..scope }, &head,
            |_| panic!("another device installed"),
        ).unwrap();
        install_confirmed_backup(
            &tx, scope, &RecoveryHead { revision_id: "newer".into(), recovery_epoch: 2, ..head.clone() },
            |_| panic!("superseded backup installed"),
        ).unwrap();
        install_confirmed_backup(
            &tx, scope, &RecoveryHead { writes_blocked: true, ..head.clone() },
            |_| panic!("blocked backup installed"),
        ).unwrap();
        assert!(install_confirmed_backup(&tx, scope, &head, |_| Err("keyring unavailable".into())).is_err());
        let keyring = PrivateSocialStore::in_memory("home", &archive.ptid).unwrap();
        for _ in 0..2 {
            install_confirmed_backup(&tx, scope, &head, |material| {
                keyring.store_recovery_master_for_revision(
                    &archive.ptid, material.epoch(), material.master().as_bytes(),
                    Some(material.revision_id()),
                )
            }).unwrap();
        }
        assert_eq!(keyring.latest_recovery_publication(&archive.ptid).unwrap(), Some((1, "backup-a".into())));
        assert_eq!(keyring.recovery_master(&archive.ptid, 1).unwrap().unwrap().as_slice(), pending.master().as_bytes());
        assert_eq!(sqlite::pending_revision(&tx, scope).unwrap().unwrap().bytes(), pending.bytes());
    }
}
