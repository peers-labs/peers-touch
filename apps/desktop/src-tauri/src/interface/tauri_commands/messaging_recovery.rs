//! Canonical Messaging Platform recovery commands.

use std::sync::Arc;

use reqwest::Method;
use serde::Deserialize;
use serde_json::json;
use tauri::{State, Window};
use ulid::Ulid;
use zeroize::Zeroizing;

use crate::application::session_resolver;
use crate::application::station_runtime::client::{
    StationClient, StationClientError, StationClientErrorKind, StationRequestScope,
};
use crate::contracts::StubPayload;
use crate::domain::crypto;
use crate::error::{AppResult, ErrorCode};
use crate::infrastructure::session_vault;
use crate::messaging::{
    decode_recovery_revision, MessagingEngine, MessagingProfileReadiness,
};
use messaging_core::proto::recovery::{
    ReadLatestRecoveryRevisionRequest, ReadLatestRecoveryRevisionResponse, ReadRecoveryHeadRequest,
    RecoveryHead, StoreRecoveryRevisionResponse,
};
use crate::secure_content::adapter::SecureContentTransport;
use crate::secure_content::prekey_runtime::maintain_content_prekeys;
use crate::secure_content::store::SecureContentStore;
use crate::state::AppState;
use messaging_core::proto::actor_device_ptid;
use messaging_core::recovery::{
    commit::{PendingRevision, RevisionScope}, sqlite, validate_recovery_phrase,
};

use super::crypto::to_stub;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MessagingRecoveryCreateInput {
    recovery_phrase: Option<String>,
    retry_revision_id: Option<String>,
}

#[derive(PartialEq, Eq)]
struct RecoverySession {
    account_id: String,
    actor_ptid: String,
    ptid: String,
    token: String,
}

fn require_session(
    state: &State<'_, Arc<AppState>>,
    window: &Window,
) -> Result<RecoverySession, AppResult<StubPayload>> {
    let account_id = session_vault::active_account_id()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppResult::fail(ErrorCode::Unauthorized, "authentication required", None))?;
    let actor_ptid = session_resolver::ptid_for_window(state.inner(), window)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppResult::fail(ErrorCode::Unauthorized, "authentication required", None))?;
    let ptid = session_resolver::ptid_for_window(state.inner(), window).ok_or_else(|| {
        AppResult::fail(
            ErrorCode::Unauthorized,
            "authenticated session has no canonical PTID",
            None,
        )
    })?;
    let token = session_resolver::token_for_window(state.inner(), window)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppResult::fail(ErrorCode::Unauthorized, "authentication required", None))?;
    Ok(RecoverySession {
        account_id,
        actor_ptid,
        ptid,
        token,
    })
}

fn identity_key_ref(actor_ptid: &str) -> String {
    crate::infrastructure::local_scope::LocalScope::from_actor_ptid(actor_ptid).identity_key_ref()
}

fn read_recovery_head(
    station: &StationClient,
    session: &RecoverySession,
) -> Result<RecoveryHead, StationClientError> {
    station.request_proto_for_actor(
        Method::GET,
        "/recovery/head",
        &session.token,
        None,
        None::<&ReadRecoveryHeadRequest>,
    )
}

fn same_scope(
    state: &State<'_, Arc<AppState>>,
    window: &Window,
    session: &RecoverySession,
    station_scope: &StationRequestScope,
) -> bool {
    require_session(state, window).is_ok_and(|current| current == *session)
        && state.station.client().active_scope().as_ref() == Some(station_scope)
}

fn timestamp_ms(timestamp: Option<&prost_types::Timestamp>) -> i64 {
    timestamp
        .map(|value| {
            value
                .seconds
                .saturating_mul(1_000)
                .saturating_add(i64::from(value.nanos) / 1_000_000)
        })
        .unwrap_or_default()
}

fn revision_json(revision: &ReadLatestRecoveryRevisionResponse) -> serde_json::Value {
    json!({
        "backupId": revision.revision_id,
        "revision": revision.revision_id,
        "formatVersion": revision.format_version,
        "createdAtUnixMs": timestamp_ms(revision.created_at.as_ref()),
        "blobSizeBytes": revision.encrypted_archive.len(),
    })
}

fn identity_json(engine: &MessagingEngine) -> Result<serde_json::Value, String> {
    let enrollment = engine
        .store()
        .device_enrollment()?
        .ok_or_else(|| "messaging recovery identity is unavailable".to_string())?;
    let certificate = enrollment.certificate;
    let device = certificate
        .device
        .as_ref()
        .ok_or_else(|| "messaging recovery identity has no endpoint".to_string())?;
    let ptid = actor_device_ptid(device)?;
    if ptid != engine.endpoint().ptid
        || device.device_id != engine.endpoint().device_id
        || certificate.actor_identity_key_fingerprint.len() != 32
    {
        return Err("messaging recovery identity binding is invalid".to_string());
    }
    Ok(json!({
        "ready": true,
        "ptid": ptid,
        "deviceId": device.device_id,
        "fingerprint": hex::encode(certificate.actor_identity_key_fingerprint),
    }))
}

fn latest_revision(
    station_client: &StationClient,
    session: &RecoverySession,
) -> Result<ReadLatestRecoveryRevisionResponse, StationClientError> {
    let revision: ReadLatestRecoveryRevisionResponse = station_client.request_proto_for_actor(
        Method::GET,
        "/recovery/latest",
        &session.token,
        None,
        None::<&ReadLatestRecoveryRevisionRequest>,
    )?;
    #[cfg(feature = "acceptance-webdriver")]
    {
        let mut revision = revision;
        if std::env::var_os("PT_MESSAGING_RECOVERY_CORRUPT_LATEST_FILE")
            .map(std::path::PathBuf::from)
            .is_some_and(|path| path.is_file())
        {
            if let Some(first) = revision.encrypted_archive.first_mut() {
                *first ^= 1;
            }
        }
        return Ok(revision);
    }
    #[cfg(not(feature = "acceptance-webdriver"))]
    Ok(revision)
}

#[tauri::command]
pub fn messaging_recovery_generate_phrase(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    if let Err(error) = require_session(&state, &window) {
        return error;
    }
    match crypto::generate_recovery_mnemonic() {
        Ok(phrase) => {
            let words = phrase.split_whitespace().collect::<Vec<_>>();
            to_stub(
                "messaging_recovery_generate_phrase",
                json!({ "words": words, "wordCount": words.len() }),
            )
        }
        Err(error) => AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to generate recovery phrase: {error}"),
            None,
        ),
    }
}

#[tauri::command]
pub fn messaging_recovery_create_revision(
    input: MessagingRecoveryCreateInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let recovery_phrase = input.recovery_phrase.map(Zeroizing::new);
    let session = match require_session(&state, &window) {
        Ok(session) => session,
        Err(error) => return error,
    };
    let Some(station_scope) = state.station.client().active_scope() else {
        return AppResult::fail(
            ErrorCode::Unauthorized,
            "recovery requires an active Station",
            None,
        );
    };
    let station = state.station.client().bound_to_scope(&station_scope);
    let engine = match state.messaging_engines.get(&session.account_id) {
        Ok(Some(engine)) => engine,
        Ok(None) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "messaging recovery requires an active profile engine",
                None,
            )
        }
        Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
    };
    let scope = RevisionScope {
        station_peer_id: &station_scope.station_peer_id,
        actor_ptid: &session.ptid,
        device_id: &engine.endpoint().device_id,
    };
    let is_current = || {
        engine.endpoint().ptid == session.ptid
            && same_scope(&state, &window, &session, &station_scope)
            && state.messaging_engines.get(&session.account_id)
                .is_ok_and(|live| live.is_some_and(|live| Arc::ptr_eq(&live, &engine)))
    };
    let conflict = |message: &str| AppResult::fail(ErrorCode::Conflict, message, None);
    let failure = |message: String| AppResult::fail(ErrorCode::InternalError, message, None);
    if !is_current() {
        return conflict("Recovery account or Station changed");
    }
    let store = engine.store();
    let existing = match store.recovery_revision_transaction(|tx| sqlite::pending_revision(tx, scope)) {
        Ok(existing) => existing,
        Err(error) => return failure(error),
    };
    let pending = match (input.retry_revision_id.as_deref(), existing) {
        (Some(id), Some(pending)) if recovery_phrase.is_none() && id == pending.revision_id() => pending,
        (Some(_), _) => return conflict("No matching pending recovery revision"),
        (None, Some(_)) => return conflict("A previous recovery upload requires confirmation"),
        (None, None) => {
            let Some(phrase) = recovery_phrase.as_ref() else {
                return AppResult::fail(ErrorCode::InvalidArgument, "Recovery phrase is required", None);
            };
            if let Err(error) = validate_recovery_phrase(phrase) {
                return AppResult::fail(ErrorCode::InvalidArgument, error, None);
            }
            let head = match read_recovery_head(&station, &session) {
                Ok(head) => head,
                Err(error) => return error.into_app_result("failed to read the recovery head"),
            };
            if messaging_core::recovery::next_commit_epoch(
                &head.revision_id, head.recovery_epoch, head.writes_blocked,
            ).is_none() {
                return conflict("Station cannot advance this recovery head; the existing backup remains readable");
            }
            let version = match store.device_enrollment() {
                Ok(Some(enrollment)) => enrollment.certificate.observed_profile_version,
                Ok(None) => return conflict("Recovery requires a verified device enrollment"),
                Err(error) => return failure(error),
            };
            let archive = match engine.build_recovery_archive(version) {
                Ok(archive) => archive,
                Err(error) => return failure(error),
            };
            let pending = match PendingRevision::prepare(
                scope, head, phrase, &Ulid::new().to_string(), crate::messaging::now_unix_ms(), &archive,
            ) {
                Ok(pending) => pending,
                Err(error) => return failure(error),
            };
            let _transition = match state.identity_transition.lock() {
                Ok(guard) => guard,
                Err(_) => return failure("Failed to coordinate recovery backup".into()),
            };
            if !is_current() {
                return conflict("Recovery account or Station changed");
            }
            match store.recovery_revision_transaction(|tx| sqlite::reserve_revision(tx, scope, &pending)) {
                Ok(true) => pending,
                Ok(false) => return conflict("A previous recovery upload requires confirmation"),
                Err(error) => return failure(error),
            }
        }
    };
    let recovery_epoch = pending.epoch();
    let finish = || store.recovery_revision_transaction(
        |tx| sqlite::finish_revision(tx, scope, pending.revision_id())
    );
    let pending_confirmation = || {
        return AppResult::fail(
            ErrorCode::Conflict,
            "Recovery upload is awaiting confirmation",
            Some(json!({ "pendingRevision": pending.revision_id() })),
        );
    };
    if !is_current() {
        return conflict("Recovery account or Station changed");
    }
    let outcome = station.post_proto_bytes_for_device::<StoreRecoveryRevisionResponse>(
        "/recovery/revision", &session.token, scope.device_id, pending.bytes().to_vec(),
    );
    let head = read_recovery_head(&station, &session);
    let _transition = match state.identity_transition.lock() {
        Ok(guard) => guard,
        Err(_) => return failure("Failed to coordinate recovery backup".into()),
    };
    if !is_current() {
        return conflict("Recovery account or Station changed");
    }
    if head.as_ref().is_ok_and(|head| pending.is_superseded(head)) {
        return match finish() {
            Ok(()) => conflict("Another device committed a newer recovery backup"),
            Err(error) => failure(error),
        };
    }
    let response = match outcome {
        Ok(response) if pending.verify_receipt(&response).is_ok() => response,
        _ => return pending_confirmation(),
    };
    match store.recovery_revision_transaction(|tx| sqlite::confirm_revision_receipt(tx, scope, &pending, &response)) {
        Ok(true) => {}
        Ok(false) => return conflict("Recovery backup is no longer pending"),
        Err(error) => return failure(error),
    }
    if !head.is_ok_and(|head| pending.is_current(&head)) {
        return pending_confirmation();
    }
    if let Err(error) = SecureContentStore::open(&session.actor_ptid).and_then(|keyring| {
        keyring.store_recovery_master_for_revision(
            &session.actor_ptid, recovery_epoch, pending.master().as_bytes(), Some(pending.revision_id()),
        )
    }) {
        return failure(format!("failed to store Secure Content recovery master: {error}"));
    }
    drop(_transition);
    let recovery_pool_ready = state
        .secure_content
        .lease_for_native_device(
            window.label(),
            &session.account_id,
            &session.actor_ptid,
            &engine.endpoint().device_id,
            &session.token,
            &station_scope,
        )
        .is_ok_and(|lease| {
            if !state.secure_content.is_current(&lease.session.key) {
                return false;
            }
            if let Err(error) = maintain_content_prekeys(&state.secure_content, &lease) {
                tracing::warn!(error = %error, "recovery PreKey maintenance pending after backup");
                return false;
            }
            let found = SecureContentTransport::new(lease.session.clone()).is_ok_and(|transport| {
                transport
                    .inventory(
                        crate::model::secure_content::ContentPreKeyKind::ContentPrekeyKindActorRecovery,
                    )
                    .is_ok_and(|inventory| {
                        inventory.current_epoch == recovery_epoch && inventory.available > 0
                    })
            });
            found && state.secure_content.is_current(&lease.session.key)
        });
    let recovery_pool_ready = recovery_pool_ready
        && read_recovery_head(&station, &session).is_ok_and(|head| pending.is_current(&head));
    let _transition = match state.identity_transition.lock() {
        Ok(guard) => guard,
        Err(_) => return failure("Failed to coordinate recovery backup".into()),
    };
    if !is_current() {
        return conflict("Recovery account or Station changed");
    }
    if recovery_pool_ready {
        if let Err(error) = finish() {
            return failure(error);
        }
    }
    to_stub(
        "messaging_recovery_create_revision",
        json!({
            "backup": {
                "backupId": response.revision_id,
                "revision": response.revision_id,
                "formatVersion": pending.format_version(),
                "createdAtUnixMs": timestamp_ms(response.created_at.as_ref()),
                "blobSizeBytes": pending.archive_len(),
            },
            "recoveryEpoch": recovery_epoch,
            "recoveryPoolReady": recovery_pool_ready,
        }),
    )
}

#[cfg(feature = "acceptance-webdriver")]
#[tauri::command]
pub fn messaging_recovery_acceptance_create_revision(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let mut recovery_phrase = match crypto::generate_recovery_mnemonic() {
        Ok(phrase) => phrase,
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                format!("failed to generate acceptance recovery phrase: {error}"),
                None,
            )
        }
    };
    messaging_recovery_create_revision(
        MessagingRecoveryCreateInput {
            recovery_phrase: Some(std::mem::take(&mut *recovery_phrase)),
            retry_revision_id: None,
        },
        state,
        window,
    )
}

#[tauri::command]
pub fn messaging_recovery_restore_latest(
    recovery_phrase: String,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let recovery_phrase = Zeroizing::new(recovery_phrase);
    let _transition = match state.identity_transition.lock() {
        Ok(guard) => guard,
        Err(_) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "Failed to coordinate identity recovery",
                None,
            )
        }
    };
    let session = match require_session(&state, &window) {
        Ok(session) => session,
        Err(error) => return error,
    };
    let station_scope = match state.station.client().active_scope() {
        Some(scope) => scope,
        _ => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "messaging recovery Home Station identity is unavailable",
                None,
            )
        }
    };
    if let Err(error) = validate_recovery_phrase(&recovery_phrase) {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            format!("invalid recovery phrase: {error}"),
            None,
        );
    }
    let engine = match state.messaging_engines.get(&session.account_id) {
        Ok(engine) => engine,
        Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
    };
    if let Some(engine) = engine.as_ref() {
        let scope = RevisionScope {
            station_peer_id: &station_scope.station_peer_id,
            actor_ptid: &session.ptid,
            device_id: &engine.endpoint().device_id,
        };
        match engine.store().recovery_revision_transaction(|tx| sqlite::pending_revision_status(tx, scope)) {
            Ok(Some(_)) => return AppResult::fail(
                ErrorCode::Conflict,
                "Continue the pending recovery backup in Settings before restoring this device",
                None,
            ),
            Ok(None) => {}
            Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
        }
    }
    let station = state.station.client().bound_to_scope(&station_scope);
    let revision = match latest_revision(&station, &session) {
        Ok(revision) => revision,
        Err(error) => return error.into_app_result("failed to fetch latest recovery revision"),
    };
    let decoded = match decode_recovery_revision(
        &recovery_phrase,
        &session.ptid,
        &revision.revision_id,
        &revision.encrypted_archive,
        &revision.encrypted_archive_sha256,
    ) {
        Ok(decoded) => decoded,
        Err(_) => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                "recovery phrase or archive integrity is invalid",
                None,
            )
        }
    };
    if revision.recovery_epoch != 0 && revision.recovery_epoch != decoded.recovery_epoch {
        return AppResult::fail(
            ErrorCode::InvalidArgument,
            "Recovery archive epoch mismatch",
            None,
        );
    }
    let recovery_epoch = decoded.recovery_epoch;
    let archive = decoded.archive;
    let reconciliation = MessagingEngine::reconcile_recovery_archive_redactions_for_profile(
        &station,
        &session.ptid,
        &session.token,
        &archive,
    );
    let reconciliation = match reconciliation {
        Ok(reconciliation) => reconciliation,
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                format!("failed to reconcile recovery redactions: {error}"),
                None,
            )
        }
    };
    if !same_scope(&state, &window, &session, &station_scope) {
        return AppResult::fail(ErrorCode::Conflict, "Recovery account or Home Station changed", None);
    }
    let recovery_revision = (revision.recovery_epoch == recovery_epoch).then_some(revision.revision_id.as_str());
    if let Err(error) = messaging_core::recovery::commit::master_for_phrase(
        &recovery_phrase, &session.ptid, recovery_epoch,
    ).and_then(|master| {
        SecureContentStore::open(&session.actor_ptid)?.store_recovery_master_for_revision(
            &session.actor_ptid, recovery_epoch, master.as_bytes(), recovery_revision,
        )
    }) {
        return AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to store Secure Content recovery master: {error}"),
            None,
        );
    }
    drop(engine);
    if let Err(error) = state
        .secure_content
        .teardown_actor_with_source(&session.actor_ptid, "identity-recovery:pre-fence")
    {
        return AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to fence Secure Content before identity recovery: {error}"),
            None,
        );
    }

    let key_ref = identity_key_ref(&session.ptid);
    let previous_seed = match crypto::load_identity_key(&key_ref) {
        Ok(identity) => identity.map(|value| Zeroizing::new(value.seed_bytes())),
        Err(error) => {
            return AppResult::fail(
                ErrorCode::InternalError,
                format!("failed to read current actor identity: {error}"),
                None,
            )
        }
    };
    if let Err(error) = crypto::store_identity_key(&key_ref, &archive.actor_identity_seed) {
        return AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to restore actor identity: {error}"),
            None,
        );
    }
    let enrollment = match state.messaging_engines.restore_profile(
        &session.account_id,
        &session.token,
        &archive,
        &reconciliation,
    ) {
        Ok(enrollment) => enrollment,
        Err(error) => {
            let rollback_result = match previous_seed {
                Some(seed) => crypto::store_identity_key(&key_ref, &seed),
                None => crypto::identity::delete_identity_key(&key_ref),
            };
            if let Err(rollback_error) = rollback_result {
                return AppResult::fail(
                    ErrorCode::InternalError,
                    format!("{error}; failed to roll back actor identity: {rollback_error}"),
                    None,
                );
            }
            return AppResult::fail(ErrorCode::InternalError, error, None);
        }
    };
    if let Err(error) = state
        .secure_content
        .teardown_actor_with_source(&session.actor_ptid, "identity-recovery:post-fence")
    {
        return AppResult::fail(
            ErrorCode::InternalError,
            format!("failed to fence Secure Content after identity recovery: {error}"),
            None,
        );
    }
    let restored_device_id = match enrollment.certificate.device.as_ref() {
        Some(device) => device.device_id.clone(),
        None => {
            return AppResult::fail(
                ErrorCode::InternalError,
                "restored messaging identity has no endpoint",
                None,
            );
        }
    };
    state
        .station
        .client()
        .set_device_id(restored_device_id.clone());
    let restored_identity = crypto::IdentityKeyPair::from_seed(&archive.actor_identity_seed);
    to_stub(
        "messaging_recovery_restore_latest",
        json!({
            "backup": revision_json(&revision),
            "recoveryEpoch": decoded.recovery_epoch,
            "actorPtid": session.actor_ptid,
            "profileId": session.account_id,
            "stationPeerId": station_scope.station_peer_id,
            "deviceId": restored_device_id,
            "fingerprint": crypto::fingerprint_hex(restored_identity.verifying_key()),
            "messageCount": archive.messages.len(),
            "conversationCount": archive.conversations.len(),
            "attachmentCount": archive.attachments.len(),
            "verifiedFingerprintCount": archive.trust.len(),
            "conversations": archive.conversations,
            "attachments": archive.attachments,
            "verifiedFingerprints": archive.trust,
        }),
    )
}

#[tauri::command]
pub fn messaging_recovery_status(
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let session = match require_session(&state, &window) {
        Ok(session) => session,
        Err(error) => return error,
    };
    let readiness = match state
        .messaging_engines
        .profile_readiness(&session.account_id)
    {
        Ok(readiness) => readiness,
        Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
    };
    // Typed messaging readiness lets the renderer project an explicit
    // recovery gate instead of entering a half-working shell when actor
    // identity continuity rejected engine activation.
    let readiness_kind = match &readiness {
        MessagingProfileReadiness::Active { .. } => "active",
        MessagingProfileReadiness::RecoveryRequired { .. } => "recovery_required",
        MessagingProfileReadiness::Inactive => "inactive",
    };
    let mut pending = serde_json::Value::Null;
    let identity = match readiness {
        MessagingProfileReadiness::Active { actor_ptid } => {
            if actor_ptid != session.actor_ptid {
                return AppResult::fail(
                    ErrorCode::Unauthorized,
                    "messaging profile does not belong to the authenticated actor",
                    None,
                );
            }
            let engine = match state.messaging_engines.get(&session.account_id) {
                Ok(Some(engine)) if engine.endpoint().ptid == session.actor_ptid => engine,
                Ok(_) => {
                    return AppResult::fail(
                        ErrorCode::InternalError,
                        "messaging profile changed while reading recovery status",
                        None,
                    )
                }
                Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
            };
            if let Some(station) = state.station.client().active_scope() {
                let scope = RevisionScope {
                    station_peer_id: &station.station_peer_id,
                    actor_ptid: &session.ptid,
                    device_id: &engine.endpoint().device_id,
                };
                match engine.store().recovery_revision_transaction(|tx| sqlite::pending_revision_status(tx, scope)) {
                    Ok(Some(status)) => pending = json!({
                        "revisionId": status.revision_id,
                        "recoveryEpoch": status.epoch,
                        "receiptVerified": status.receipt_verified,
                    }),
                    Ok(None) => {}
                    Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
                }
                if !same_scope(&state, &window, &session, &station) {
                    return AppResult::fail(ErrorCode::Conflict, "Recovery account or Station changed", None);
                }
            }
            match identity_json(engine.as_ref()) {
                Ok(identity) => identity,
                Err(error) => return AppResult::fail(ErrorCode::InternalError, error, None),
            }
        }
        MessagingProfileReadiness::RecoveryRequired { actor_ptid } => {
            if actor_ptid != session.actor_ptid {
                return AppResult::fail(
                    ErrorCode::Unauthorized,
                    "recovery profile does not belong to the authenticated actor",
                    None,
                );
            }
            serde_json::Value::Null
        }
        MessagingProfileReadiness::Inactive => serde_json::Value::Null,
    };
    match latest_revision(state.station.client(), &session) {
        Ok(revision) => to_stub(
            "messaging_recovery_status",
            json!({
                "readiness": readiness_kind,
                "identity": identity,
                "exists": true,
                "latest": revision_json(&revision),
                "pending": pending,
            }),
        ),
        Err(error) if matches!(error.kind, StationClientErrorKind::HttpStatus(404)) => to_stub(
            "messaging_recovery_status",
            json!({
                "readiness": readiness_kind,
                "identity": identity,
                "exists": false,
                "latest": serde_json::Value::Null,
                "pending": pending,
            }),
        ),
        Err(error) => error.into_app_result("failed to fetch recovery backup status"),
    }
}

#[tauri::command]
pub fn messaging_recovery_list_revisions(
    limit: Option<u32>,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> AppResult<StubPayload> {
    let _ = limit;
    let session = match require_session(&state, &window) {
        Ok(session) => session,
        Err(error) => return error,
    };
    match latest_revision(state.station.client(), &session) {
        Ok(revision) => to_stub(
            "messaging_recovery_list_revisions",
            json!({ "backups": [revision_json(&revision)] }),
        ),
        Err(error) if matches!(error.kind, StationClientErrorKind::HttpStatus(404)) => to_stub(
            "messaging_recovery_list_revisions",
            json!({ "backups": [] }),
        ),
        Err(error) => error.into_app_result("failed to list recovery backup revisions"),
    }
}
