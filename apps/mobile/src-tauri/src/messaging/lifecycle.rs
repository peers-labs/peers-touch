use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use messaging_core::attachment::AttachmentTransferControl;
use messaging_core::contracts::{ConversationProjection, CryptoEndpoint};
use messaging_core::crypto::prekeys::{PendingPreKeyBundle, PreKeyBundleBackup};
use messaging_core::engine::{
    activate_engine, advance_engine_consumer_epoch, begin_engine_stop, complete_engine_start,
    complete_engine_stop, fail_engine, recover_interrupted_engine, resume_engine, suspend_engine,
    validate_active_engine, validate_engine_fence, CommandReconciliationProgress, EngineFence,
    EngineLifecycleRecord, EnginePhase,
};
use messaging_core::identity::{
    generate_device_identity_for_device_from_parts, DeviceEnrollmentRepository,
};
use messaging_core::inbox::DrainProgress;
use messaging_core::outbox::CommandDispatchProgress;
use messaging_core::ports::LifecycleCancellation;
use messaging_core::recovery::{MessagingRecoveryArchive, RecoveryReconciliation};
use messaging_core::store::MessagingRepository;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Runtime};
use zeroize::Zeroizing;

use crate::domain::crypto::identity_keys;
use crate::error::{MobileError, MobileResult};
use crate::platform::secure_storage::SecureStorage;

use messaging_core::recovery::commit::{RestoredRecoveryMaster, RevisionScope};

use super::engine::{
    validate_account_scope, DeviceSigningSeedBackup, MessageDraftResumeProgress,
    MobileMessagingEngine,
};
use super::transport::MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED;

const DATABASE_KEY_PREFIX: &str = "messaging.v1.sqlcipher";
const MAX_CONTINUATION_CYCLES: usize = 8;
const FAILURE_RETRY_DELAY: Duration = Duration::from_secs(1);
pub const MOBILE_MESSAGING_PROJECTION_EVENT: &str = "mobile:messaging-projection-changed";

const DEVICE_SEED_PREFIX: &str = "messaging.v1.device-signing-seed";

/// Backs the device signing seed into native secure storage, which (unlike the
/// wipeable app-data database) preserves the device identity across reinstalls.
struct StorageDeviceSeedBackup<'a> {
    storage: &'a SecureStorage,
    key: String,
}

impl<'a> StorageDeviceSeedBackup<'a> {
    fn new(
        storage: &'a SecureStorage,
        station_peer_id: &str,
        actor_ptid: &str,
        device_id: &str,
    ) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(station_peer_id.as_bytes());
        hasher.update([0x1f]);
        hasher.update(actor_ptid.as_bytes());
        hasher.update([0x1f]);
        hasher.update(device_id.as_bytes());
        let digest = hasher.finalize();
        let suffix: String = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
        Self {
            storage,
            key: format!("{DEVICE_SEED_PREFIX}.{suffix}"),
        }
    }
}

pub(crate) fn linked_device_seed(
    storage: &SecureStorage,
    station: &str,
    actor: &str,
    device: &str,
) -> MobileResult<Option<Zeroizing<[u8; 32]>>> {
    StorageDeviceSeedBackup::new(storage, station, actor, device)
        .load()
        .map(|seed| seed.map(Zeroizing::new))
        .map_err(MobileError::messaging)
}

pub(crate) fn import_linked_device_seed(
    storage: &SecureStorage,
    station: &str,
    actor: &str,
    device: &str,
    seed: &[u8; 32],
) -> MobileResult<()> {
    let backup = StorageDeviceSeedBackup::new(storage, station, actor, device);
    if backup
        .load()
        .map_err(MobileError::messaging)?
        .is_some_and(|old| old != *seed)
    {
        return Err(MobileError::messaging("deviceLink.deviceIdentityConflict"));
    }
    backup.store(seed).map_err(MobileError::messaging)?;
    if backup.load().map_err(MobileError::messaging)? != Some(*seed) {
        return Err(MobileError::messaging("deviceLink.devicePersistenceFailed"));
    }
    Ok(())
}

impl DeviceSigningSeedBackup for StorageDeviceSeedBackup<'_> {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        let stored = self
            .storage
            .get(&self.key)
            .map_err(|e| format!("read device seed backup: {e}"))?;
        let Some(value) = stored else { return Ok(None) };
        let bytes = B64
            .decode(value.trim())
            .map_err(|e| format!("device seed backup is not base64: {e}"))?;
        if bytes.len() != 32 {
            return Err("device seed backup must be 32 bytes".to_string());
        }
        let mut seed = [0u8; 32];
        seed.copy_from_slice(&bytes);
        Ok(Some(seed))
    }

    fn store(&self, seed: &[u8; 32]) -> Result<(), String> {
        self.storage
            .set(&self.key, &B64.encode(seed))
            .map_err(|e| format!("write device seed backup: {e}"))
    }
}

const PREKEY_BUNDLE_PREFIX: &str = "messaging.v1.prekey-bundle";

/// Backs the published Direct prekey bundle into native secure storage so a
/// reinstall can restore the identical signed prekey + one-time keys instead
/// of rotating them (the Station rejects a replay that rotates live ids).
struct StoragePreKeyBundleBackup {
    storage: SecureStorage,
    key: String,
}

impl StoragePreKeyBundleBackup {
    fn new(
        storage: SecureStorage,
        station_peer_id: &str,
        actor_ptid: &str,
        device_id: &str,
    ) -> Arc<Self> {
        let mut hasher = Sha256::new();
        hasher.update(station_peer_id.as_bytes());
        hasher.update([0x1f]);
        hasher.update(actor_ptid.as_bytes());
        hasher.update([0x1f]);
        hasher.update(device_id.as_bytes());
        let digest = hasher.finalize();
        let suffix: String = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
        Arc::new(Self {
            storage,
            key: format!("{PREKEY_BUNDLE_PREFIX}.{suffix}"),
        })
    }
}

impl PreKeyBundleBackup for StoragePreKeyBundleBackup {
    fn load_bundle(&self) -> Result<Option<PendingPreKeyBundle>, String> {
        let stored = self
            .storage
            .get(&self.key)
            .map_err(|e| format!("read prekey bundle backup: {e}"))?;
        let Some(value) = stored else { return Ok(None) };
        let bundle = serde_json::from_str(value.trim())
            .map_err(|e| format!("prekey bundle backup is invalid: {e}"))?;
        Ok(Some(bundle))
    }

    fn store_bundle(&self, bundle: &PendingPreKeyBundle) -> Result<(), String> {
        // Merge by prekey id so replenishment batches accumulate on the same
        // continuity record instead of re-rotating existing ids.
        let mut merged = match self.load_bundle()? {
            Some(existing) => existing,
            None => PendingPreKeyBundle {
                signed_prekey_id: bundle.signed_prekey_id,
                signed_prekey_private: bundle.signed_prekey_private,
                one_time_prekeys: Vec::new(),
            },
        };
        if bundle.signed_prekey_id >= merged.signed_prekey_id {
            merged.signed_prekey_id = bundle.signed_prekey_id;
            merged.signed_prekey_private = bundle.signed_prekey_private;
        }
        let mut by_id: BTreeMap<i32, [u8; 32]> = merged.one_time_prekeys.into_iter().collect();
        for (id, key) in &bundle.one_time_prekeys {
            by_id.insert(*id, *key);
        }
        merged.one_time_prekeys = by_id.into_iter().collect();

        let encoded = serde_json::to_string(&merged)
            .map_err(|e| format!("encode prekey bundle backup: {e}"))?;
        self.storage
            .set(&self.key, &encoded)
            .map_err(|e| format!("write prekey bundle backup: {e}"))
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MessagingWorkerPhase {
    Running,
    Suspended,
    Stopping,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MessagingProjectionEvent {
    pub station_peer_id: String,
    pub actor_ptid: String,
    pub profile_id: String,
    pub activation_generation: u64,
    pub cycle_id: u64,
    pub conversation_id: String,
    pub event_id: String,
    pub lane_sequence: i64,
}

type ProjectionEventSink =
    Arc<dyn Fn(MessagingProjectionEvent) -> Result<(), String> + Send + Sync>;

#[derive(Debug, Clone)]
pub struct MessagingWorkerCycleResult {
    pub device_enrolled: bool,
    pub drain: DrainProgress,
    pub delivery_receipt_submitted: bool,
    pub reconciliation: CommandReconciliationProgress,
    pub command: CommandDispatchProgress,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MessagingRuntimeStatus {
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub station_peer_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub station_origin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor_ptid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    pub device_enrolled: bool,
    pub lane_sequence: i64,
    pub consumer_epoch: u64,
    pub conversation_count: usize,
    pub activation_generation: u64,
    pub worker_phase: MessagingWorkerPhase,
}

impl MessagingRuntimeStatus {
    pub(crate) fn inactive() -> Self {
        Self {
            active: false,
            profile_id: None,
            station_peer_id: None,
            station_origin: None,
            actor_ptid: None,
            device_id: None,
            device_enrolled: false,
            lane_sequence: 0,
            consumer_epoch: 0,
            conversation_count: 0,
            activation_generation: 0,
            worker_phase: MessagingWorkerPhase::Suspended,
        }
    }
}

struct ActiveMessagingRuntime {
    engine: Arc<MobileMessagingEngine>,
    worker: MobileMessagingWorker,
}

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct AcceptanceArchiveScope {
    pub profile_id: String,
    pub station_peer_id: String,
    pub station_origin: String,
    pub actor_ptid: String,
    pub device_id: String,
    pub session_id: String,
    pub lifecycle_generation: u64,
    pub os_generation: u64,
}

#[cfg(feature = "acceptance-harness")]
impl AcceptanceArchiveScope {
    fn matches_engine(&self, engine: &MobileMessagingEngine) -> bool {
        self.profile_id == engine.profile_id()
            && self.station_peer_id == engine.scope().station_peer_id
            && self.station_origin == engine.scope().station_origin
            && self.actor_ptid == engine.scope().actor_ptid
            && self.device_id == engine.scope().device_id
    }
}

#[cfg(feature = "acceptance-harness")]
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceArchiveReadback {
    pub profile_id: String,
    pub station_peer_id: String,
    pub actor_ptid: String,
    pub device_id: String,
    pub capture_phase: &'static str,
    pub rows: super::adapter::AcceptanceArchiveRows,
}

#[cfg(feature = "acceptance-harness")]
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceArchivePendingEngine {
    pub profile_id: String,
    pub station_peer_id: String,
    pub station_origin: String,
    pub actor_ptid: String,
    pub device_id: String,
    pub capture_phase: &'static str,
    pub activation_generation: u64,
    pub device_enrolled: bool,
}

#[cfg(feature = "acceptance-harness")]
#[derive(Serialize)]
#[serde(untagged)]
pub enum AcceptanceArchiveOutput {
    Rows(AcceptanceArchiveReadback),
    PendingEngine(AcceptanceArchivePendingEngine),
}

#[cfg(feature = "acceptance-harness")]
struct AcceptanceArchiveObservation {
    scope: AcceptanceArchiveScope,
    selection: super::adapter::AcceptanceArchiveSelection,
    readback: Option<Result<AcceptanceArchiveReadback, String>>,
    reader: Option<AcceptanceArchiveReader>,
}

#[cfg(feature = "acceptance-harness")]
struct AcceptanceArchiveReader {
    reservation: Arc<()>,
    sender: tokio::sync::oneshot::Sender<Result<AcceptanceArchiveReadback, String>>,
}

#[cfg(feature = "acceptance-harness")]
pub(crate) struct AcceptanceArchiveRead<'a> {
    runtime: &'a MobileMessagingRuntime,
    reservation: Arc<()>,
    receiver: tokio::sync::oneshot::Receiver<Result<AcceptanceArchiveReadback, String>>,
}

#[cfg(feature = "acceptance-harness")]
impl AcceptanceArchiveRead<'_> {
    pub(crate) async fn wait(
        mut self,
        timeout: Duration,
    ) -> MobileResult<Option<AcceptanceArchiveReadback>> {
        // Admission locks are released before this future is polled. The restore
        // publishes under its original Session/visibility locks before activation.
        tokio::time::timeout(timeout, &mut self.receiver)
            .await
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_TIMEOUT"))?
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_CANCELLED"))?
            .map(Some)
            .map_err(MobileError::messaging)
    }
}

#[cfg(feature = "acceptance-harness")]
impl Drop for AcceptanceArchiveRead<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.runtime.archive_observation.lock() {
            if slot
                .as_ref()
                .and_then(|observation| observation.reader.as_ref())
                .is_some_and(|reader| Arc::ptr_eq(&reader.reservation, &self.reservation))
            {
                *slot = None;
            }
        }
    }
}

#[cfg(feature = "acceptance-harness")]
impl AcceptanceArchiveObservation {
    fn capture(&mut self, store: &super::adapter::MobileMessagingStore) {
        if self.readback.is_some() {
            return;
        }
        self.readback = Some(store.observe_selected_archive(&self.selection).map(|rows| {
            AcceptanceArchiveReadback {
                profile_id: self.scope.profile_id.clone(),
                station_peer_id: self.scope.station_peer_id.clone(),
                actor_ptid: self.scope.actor_ptid.clone(),
                device_id: self.scope.device_id.clone(),
                capture_phase: "after_restore_commit_before_activate",
                rows,
            }
        }));
    }

    fn publish(&mut self) -> bool {
        let Some(result) = self.readback.as_ref() else {
            return false;
        };
        let Some(reader) = self.reader.take() else {
            return false;
        };
        let _ = reader.sender.send(result.clone());
        true
    }
}

#[derive(Default)]
pub struct MobileMessagingRuntime {
    active: Mutex<Option<ActiveMessagingRuntime>>,
    last_lifecycle: Mutex<Option<EngineLifecycleRecord>>,
    #[cfg(feature = "acceptance-harness")]
    archive_observation: Mutex<Option<AcceptanceArchiveObservation>>,
}

impl MobileMessagingRuntime {
    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn acceptance_archive_pending_engine(
        &self,
        scope: AcceptanceArchiveScope,
    ) -> MobileResult<Option<AcceptanceArchivePendingEngine>> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let Some(current) = active.as_ref() else {
            return Ok(None);
        };
        if !scope.matches_engine(&current.engine) {
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        }
        if DeviceEnrollmentRepository::pending_device_enrollment(current.engine.store())
            .map_err(MobileError::messaging)?
            .is_none()
        {
            return Err(MobileError::messaging(
                "ARCHIVE_OBSERVATION_FRESH_DEVICE_REQUIRED",
            ));
        }
        // Identity continuity failure parks the engine and ends its worker.
        // Read the retained generation without requiring that worker to be live.
        let activation_generation = current
            .worker
            .lifecycle_generation()
            .map_err(MobileError::messaging)?;
        if activation_generation == 0 {
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        }
        Ok(Some(AcceptanceArchivePendingEngine {
            profile_id: scope.profile_id,
            station_peer_id: scope.station_peer_id,
            station_origin: scope.station_origin,
            actor_ptid: scope.actor_ptid,
            device_id: scope.device_id,
            capture_phase: "pending_engine_before_restore",
            activation_generation,
            device_enrolled: false,
        }))
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn acceptance_archive_source(
        &self,
        scope: AcceptanceArchiveScope,
        selection: super::adapter::AcceptanceArchiveSelection,
    ) -> MobileResult<Option<AcceptanceArchiveReadback>> {
        selection.validate().map_err(MobileError::messaging)?;
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let slot = self
            .archive_observation
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        if slot.is_some() {
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_ALREADY_ARMED"));
        }
        let current = active
            .as_ref()
            .filter(|current| scope.matches_engine(&current.engine))
            .ok_or_else(|| MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"))?;
        let rows = current
            .engine
            .store()
            .observe_selected_archive(&selection)
            .map_err(MobileError::messaging)?;
        Ok(Some(AcceptanceArchiveReadback {
            profile_id: scope.profile_id,
            station_peer_id: scope.station_peer_id,
            actor_ptid: scope.actor_ptid,
            device_id: scope.device_id,
            capture_phase: "source_persisted_before_backup",
            rows,
        }))
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn clear_acceptance_archive_observation(&self) -> MobileResult<()> {
        *self
            .archive_observation
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))? = None;
        Ok(())
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn cancel_acceptance_archive_observation(
        &self,
        scope: &AcceptanceArchiveScope,
    ) -> MobileResult<Option<AcceptanceArchiveReadback>> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let mut slot = self
            .archive_observation
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let matches = active
            .as_ref()
            .is_some_and(|current| scope.matches_engine(&current.engine))
            && slot
                .as_ref()
                .is_none_or(|observation| observation.scope == *scope);
        *slot = None;
        if !matches {
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        }
        Ok(None)
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn arm_acceptance_archive_observation(
        &self,
        scope: AcceptanceArchiveScope,
        selection: super::adapter::AcceptanceArchiveSelection,
    ) -> MobileResult<Option<AcceptanceArchiveReadback>> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let mut slot = self
            .archive_observation
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let Some(current) = active
            .as_ref()
            .filter(|current| scope.matches_engine(&current.engine))
        else {
            let engine = active.as_ref().map(|current| &current.engine);
            log::warn!(
                target: "messaging-lifecycle",
                "archive observation arm rejected: engine_present={} profile_match={} station_match={} origin_match={} actor_match={} device_match={}",
                engine.is_some(),
                engine.is_some_and(|engine| scope.profile_id == engine.profile_id()),
                engine.is_some_and(|engine| scope.station_peer_id == engine.scope().station_peer_id),
                engine.is_some_and(|engine| scope.station_origin == engine.scope().station_origin),
                engine.is_some_and(|engine| scope.actor_ptid == engine.scope().actor_ptid),
                engine.is_some_and(|engine| scope.device_id == engine.scope().device_id),
            );
            *slot = None;
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        };
        if slot
            .as_ref()
            .is_some_and(|observation| observation.scope != scope)
        {
            log::warn!(
                target: "messaging-lifecycle",
                "archive observation arm rejected: reason=observer_scope",
            );
            *slot = None;
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        }
        selection.validate().map_err(MobileError::messaging)?;
        if DeviceEnrollmentRepository::pending_device_enrollment(current.engine.store())
            .map_err(MobileError::messaging)?
            .is_none()
        {
            return Err(MobileError::messaging(
                "ARCHIVE_OBSERVATION_FRESH_DEVICE_REQUIRED",
            ));
        }
        if slot.is_some() {
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_ALREADY_ARMED"));
        }
        *slot = Some(AcceptanceArchiveObservation {
            scope,
            selection,
            readback: None,
            reader: None,
        });
        Ok(None)
    }

    #[cfg(feature = "acceptance-harness")]
    pub(crate) fn begin_acceptance_archive_read(
        &self,
        scope: AcceptanceArchiveScope,
    ) -> MobileResult<AcceptanceArchiveRead<'_>> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        let mut slot = self
            .archive_observation
            .lock()
            .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
        if !active
            .as_ref()
            .is_some_and(|current| scope.matches_engine(&current.engine))
            || slot
                .as_ref()
                .is_some_and(|observation| observation.scope != scope)
        {
            *slot = None;
            return Err(MobileError::messaging("ARCHIVE_OBSERVATION_SCOPE_STALE"));
        }
        let observation = slot
            .as_mut()
            .ok_or_else(|| MobileError::messaging("ARCHIVE_OBSERVATION_NOT_ARMED"))?;
        if observation.reader.is_some() {
            return Err(MobileError::messaging(
                "ARCHIVE_OBSERVATION_ALREADY_READING",
            ));
        }
        let reservation = Arc::new(());
        let (sender, receiver) = tokio::sync::oneshot::channel();
        observation.reader = Some(AcceptanceArchiveReader {
            reservation: reservation.clone(),
            sender,
        });
        // A late reader consumes only the immutable pre-activation snapshot.
        if observation.publish() {
            *slot = None;
        }
        Ok(AcceptanceArchiveRead {
            runtime: self,
            reservation,
            receiver,
        })
    }

    pub fn activate<R: Runtime>(
        &self,
        app: AppHandle<R>,
        data_root: &Path,
        storage: &SecureStorage,
        station_peer_id: String,
        station_origin: String,
        actor_ptid: String,
        device_id: String,
        actor_profile_version: u64,
        access_token: String,
    ) -> MobileResult<MessagingRuntimeStatus> {
        let station_peer_id = station_peer_id.trim().to_string();
        let station_origin = station_origin.trim_end_matches('/').to_string();
        let actor_ptid = actor_ptid.trim().to_string();
        let device_id = device_id.trim().to_string();
        validate_account_scope(&station_peer_id, &station_origin, &actor_ptid)
            .map_err(MobileError::messaging)?;
        if actor_profile_version == 0 {
            return Err(MobileError::messaging(
                "mobile messaging actor profile revision is unavailable",
            ));
        }
        let user_scope = format!("{station_peer_id}|{actor_ptid}");
        let actor_identity = identity_keys::ensure_identity(storage, &user_scope, &actor_ptid)?;
        let actor_identity_seed = actor_identity.signing_key.to_bytes();
        let profile_id = profile_id(&station_peer_id, &actor_ptid);
        let database_key = load_or_create_database_key(storage, &profile_id)?;
        let database_path = database_path(data_root, &profile_id)?;
        let projection_app = app.clone();
        let event_sink: ProjectionEventSink = Arc::new(move |event| {
            projection_app
                .emit(MOBILE_MESSAGING_PROJECTION_EVENT, event)
                .map_err(|error| format!("emit mobile messaging projection event: {error}"))
        });
        let wake_station_peer_id = station_peer_id.clone();
        let wake_actor_ptid = actor_ptid.clone();
        let seed_backup =
            StorageDeviceSeedBackup::new(storage, &station_peer_id, &actor_ptid, &device_id);
        let prekey_backup: Arc<dyn PreKeyBundleBackup> = StoragePreKeyBundleBackup::new(
            storage.clone(),
            &station_peer_id,
            &actor_ptid,
            &device_id,
        );
        let status = self
            .activate_with_material(
                &database_path,
                profile_id,
                station_peer_id,
                station_origin,
                actor_ptid,
                device_id,
                &database_key,
                actor_identity_seed,
                actor_profile_version,
                access_token,
                event_sink,
                &seed_backup,
                prekey_backup,
            )
            .map_err(MobileError::messaging)?;
        self.wake(&wake_station_peer_id, &wake_actor_ptid)?;
        Ok(status)
    }

    fn activate_with_material(
        &self,
        database_path: &Path,
        profile_id: String,
        station_peer_id: String,
        station_origin: String,
        actor_ptid: String,
        device_id: String,
        database_key: &[u8; 32],
        actor_identity_seed: [u8; 32],
        actor_profile_version: u64,
        access_token: String,
        event_sink: ProjectionEventSink,
        seed_backup: &dyn DeviceSigningSeedBackup,
        prekey_backup: Arc<dyn PreKeyBundleBackup>,
    ) -> Result<MessagingRuntimeStatus, String> {
        validate_account_scope(&station_peer_id, &station_origin, &actor_ptid)?;
        let mut active = self
            .active
            .lock()
            .map_err(|_| "mobile messaging runtime lock poisoned".to_string())?;
        #[cfg(feature = "acceptance-harness")]
        {
            let mut slot = self
                .archive_observation
                .lock()
                .map_err(|_| "ARCHIVE_OBSERVATION_LOCK_FAILED".to_string())?;
            if slot.as_ref().is_some_and(|observation| {
                let scope = &observation.scope;
                scope.profile_id != profile_id
                    || scope.station_peer_id != station_peer_id
                    || scope.station_origin != station_origin
                    || scope.actor_ptid != actor_ptid
                    || scope.device_id != device_id
            }) {
                *slot = None;
            }
        }
        if let Some(runtime) = active.as_ref() {
            if runtime.engine.profile_id() != profile_id
                || runtime.engine.scope().station_peer_id != station_peer_id
                || runtime.engine.scope().actor_ptid != actor_ptid
                || runtime.engine.scope().device_id != device_id
            {
                return Err(
                    "mobile messaging runtime is already bound to another account".to_string(),
                );
            }
            if runtime.engine.scope().station_origin == station_origin
                && runtime.worker.is_active()?
            {
                runtime.engine.refresh_access_token(access_token)?;
                if runtime.worker.phase()? == MessagingWorkerPhase::Suspended {
                    runtime.worker.resume()?;
                }
                return status_for_active(runtime);
            }
            log::debug!(
                target: "messaging-lifecycle",
                "replacing worker: generation={} phase={:?} same_origin={}",
                runtime.worker.lifecycle_generation()?,
                runtime.worker.phase()?,
                runtime.engine.scope().station_origin == station_origin,
            );
        }
        let previous_lifecycle =
            if let Some(ActiveMessagingRuntime { engine, worker }) = active.take() {
                engine.attachment_file_access.revoke_all();
                let lifecycle = worker.stop()?;
                drop(engine);
                Some(lifecycle)
            } else {
                self.last_lifecycle
                    .lock()
                    .map_err(|_| "mobile messaging lifecycle history lock poisoned".to_string())?
                    .take()
            };
        let engine = match MobileMessagingEngine::open(
            database_path,
            profile_id,
            station_peer_id,
            station_origin,
            actor_ptid,
            device_id,
            database_key,
            actor_identity_seed,
            actor_profile_version,
            access_token,
            seed_backup,
            prekey_backup,
        ) {
            Ok(engine) => Arc::new(engine),
            Err(error) => {
                *self.last_lifecycle.lock().map_err(|_| {
                    "mobile messaging lifecycle history lock poisoned".to_string()
                })? = previous_lifecycle;
                return Err(error);
            }
        };
        let lifecycle_fallback = previous_lifecycle.clone();
        let worker =
            match MobileMessagingWorker::start(engine.clone(), previous_lifecycle, event_sink) {
                Ok(worker) => worker,
                Err(error) => {
                    *self.last_lifecycle.lock().map_err(|_| {
                        "mobile messaging lifecycle history lock poisoned".to_string()
                    })? = lifecycle_fallback;
                    return Err(error);
                }
            };
        let runtime = ActiveMessagingRuntime { engine, worker };
        let status = status_for_active(&runtime)?;
        log::debug!(
            target: "messaging-lifecycle",
            "started worker: generation={}",
            status.activation_generation,
        );
        *active = Some(runtime);
        Ok(status)
    }

    pub fn status(&self) -> MobileResult<MessagingRuntimeStatus> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        active
            .as_ref()
            .map(|runtime| status_for_active(runtime).map_err(MobileError::messaging))
            .unwrap_or_else(|| Ok(MessagingRuntimeStatus::inactive()))
    }

    pub fn recover_fresh_install_identity<R: Runtime>(
        &self,
        app: AppHandle<R>,
        data_root: &Path,
        storage: &SecureStorage,
        station_peer_id: String,
        station_origin: String,
        actor_ptid: String,
        device_id: String,
        archive: &MessagingRecoveryArchive,
        reconciliation: &RecoveryReconciliation,
        recovery_master: &RestoredRecoveryMaster,
        actor_profile_version: u64,
        access_token: String,
        #[cfg(feature = "acceptance-harness")] observation_session: (&str, u64, u64),
    ) -> MobileResult<MessagingRuntimeStatus> {
        validate_account_scope(&station_peer_id, &station_origin, &actor_ptid)
            .map_err(MobileError::messaging)?;
        if device_id.trim().is_empty()
            || archive.ptid != actor_ptid
            || actor_profile_version < archive.actor_profile_version
        {
            return Err(MobileError::coded(
                "MOBILE_MESSAGING_IDENTITY_RECOVERY_INVALID",
                "recovered messaging identity is incomplete",
            ));
        }
        let mut active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        let current = active
            .as_ref()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        validate_active_scope(&current.engine, &station_peer_id, &actor_ptid)?;
        if current.engine.scope().device_id != device_id
            || current.engine.scope().station_origin != station_origin
        {
            return Err(MobileError::coded(
                "MOBILE_MESSAGING_IDENTITY_RECOVERY_STALE_SCOPE",
                "recovered messaging identity does not match the active Session device",
            ));
        }
        let (device_seed, _) = current
            .engine
            .store()
            .device_signing_seed()
            .map_err(MobileError::messaging)?
            .ok_or_else(|| {
                MobileError::messaging("replacement device signing key is unavailable")
            })?;
        let recovered = generate_device_identity_for_device_from_parts(
            &actor_ptid,
            &device_id,
            &archive.actor_identity_seed,
            actor_profile_version,
            Some(&device_seed),
        )
        .map_err(MobileError::messaging)?;
        current.engine.attachment_file_access.revoke_all();
        let current = active
            .take()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        // The harness holds the existing lifecycle fence until the committed
        // store is observed. Production builds keep the original lock lifetime.
        #[cfg(not(feature = "acceptance-harness"))]
        drop(active);
        let lifecycle = current.worker.stop().map_err(MobileError::messaging)?;
        *self.last_lifecycle.lock().map_err(|_| {
            MobileError::messaging("mobile messaging lifecycle history lock poisoned")
        })? = Some(lifecycle);

        let user_scope = format!("{station_peer_id}|{actor_ptid}");
        let previous_seed = identity_keys::replace_identity_seed(
            storage,
            &user_scope,
            &actor_ptid,
            &archive.actor_identity_seed,
        )?;
        if let Err(error) = current.engine.store().replace_fresh_install_identity(
            &recovered,
            archive,
            reconciliation,
            Some((
                RevisionScope {
                    station_peer_id: &station_peer_id,
                    actor_ptid: &actor_ptid,
                    device_id: &device_id,
                },
                recovery_master,
            )),
        ) {
            let rollback = identity_keys::restore_identity_seed(
                storage,
                &user_scope,
                &actor_ptid,
                previous_seed.as_deref(),
            );
            drop(current.engine);
            #[cfg(feature = "acceptance-harness")]
            {
                self.clear_acceptance_archive_observation()?;
                drop(active);
            }
            let _ = self.activate(
                app,
                data_root,
                storage,
                station_peer_id,
                station_origin,
                actor_ptid,
                device_id,
                actor_profile_version,
                access_token,
            );
            if let Err(rollback_error) = rollback {
                return Err(MobileError::messaging(format!(
                    "{error}; failed to roll back actor identity: {rollback_error}"
                )));
            }
            return Err(MobileError::messaging(error));
        }
        #[cfg(feature = "acceptance-harness")]
        {
            let mut slot = self
                .archive_observation
                .lock()
                .map_err(|_| MobileError::messaging("ARCHIVE_OBSERVATION_LOCK_FAILED"))?;
            if slot.as_ref().is_some_and(|observation| {
                !observation.scope.matches_engine(&current.engine)
                    || observation.scope.session_id != observation_session.0
                    || observation.scope.lifecycle_generation != observation_session.1
                    || observation.scope.os_generation != observation_session.2
            }) {
                *slot = None;
            }
            if let Some(observation) = slot.as_mut() {
                observation.capture(current.engine.store());
                if observation.publish() {
                    *slot = None;
                }
            }
            drop(slot);
            drop(active);
        }
        drop(current.engine);
        self.activate(
            app,
            data_root,
            storage,
            station_peer_id,
            station_origin,
            actor_ptid,
            device_id,
            actor_profile_version,
            access_token,
        )
    }

    pub fn conversations(
        &self,
        station_peer_id: &str,
        actor_ptid: &str,
    ) -> MobileResult<Vec<ConversationProjection>> {
        let engine = self.active_engine(station_peer_id, actor_ptid)?;
        engine.conversations().map_err(MobileError::messaging)
    }

    pub fn deactivate(
        &self,
        station_peer_id: &str,
        actor_ptid: &str,
    ) -> MobileResult<MessagingRuntimeStatus> {
        #[cfg(feature = "acceptance-harness")]
        self.clear_acceptance_archive_observation()?;
        let mut active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        let Some(active_runtime) = active.as_ref() else {
            return Ok(MessagingRuntimeStatus::inactive());
        };
        validate_active_scope(&active_runtime.engine, station_peer_id, actor_ptid)?;
        let active_runtime = active
            .take()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime disappeared"))?;
        active_runtime.engine.attachment_file_access.revoke_all();
        drop(active);
        let lifecycle = active_runtime
            .worker
            .stop()
            .map_err(MobileError::messaging)?;
        *self.last_lifecycle.lock().map_err(|_| {
            MobileError::messaging("mobile messaging lifecycle history lock poisoned")
        })? = Some(lifecycle);
        Ok(MessagingRuntimeStatus::inactive())
    }

    pub fn suspend(&self) -> MobileResult<()> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        if let Some(runtime) = active.as_ref() {
            runtime.engine.attachment_file_access.revoke_all();
            runtime.worker.suspend().map_err(MobileError::messaging)?;
        }
        Ok(())
    }

    pub fn resume(&self, station_peer_id: &str, actor_ptid: &str) -> MobileResult<()> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        let runtime = active
            .as_ref()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        validate_active_scope(&runtime.engine, station_peer_id, actor_ptid)?;
        runtime.worker.resume().map_err(MobileError::messaging)?;
        runtime.engine.attachment_file_access.resume();
        Ok(())
    }

    pub fn wake(&self, station_peer_id: &str, actor_ptid: &str) -> MobileResult<u64> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        let runtime = active
            .as_ref()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        validate_active_scope(&runtime.engine, station_peer_id, actor_ptid)?;
        runtime.worker.wake().map_err(MobileError::messaging)
    }

    pub fn reconcile(
        &self,
        station_peer_id: &str,
        actor_ptid: &str,
    ) -> MobileResult<MessagingWorkerCycleResult> {
        let (waiter, cycle_id) = self.request_reconcile(station_peer_id, actor_ptid)?;
        waiter
            .wait_for_cycle(cycle_id)
            .map_err(MobileError::messaging)
    }

    pub fn request_reconcile(
        &self,
        station_peer_id: &str,
        actor_ptid: &str,
    ) -> MobileResult<(MessagingCycleWaiter, u64)> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?;
        let runtime = active
            .as_ref()
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        validate_active_scope(&runtime.engine, station_peer_id, actor_ptid)?;
        if runtime.worker.phase().map_err(MobileError::messaging)?
            == MessagingWorkerPhase::Suspended
        {
            return Err(MobileError::messaging(
                "mobile messaging worker is suspended",
            ));
        }
        let cycle_id = runtime.worker.wake().map_err(MobileError::messaging)?;
        Ok((runtime.worker.waiter(), cycle_id))
    }

    pub(crate) fn file_access_scope(
        &self,
        owner: &str,
    ) -> MobileResult<(Arc<MobileMessagingEngine>, String)> {
        self.file_access_context(owner, true)
    }

    pub(crate) fn file_release_scope(
        &self,
        owner: &str,
    ) -> MobileResult<(Arc<MobileMessagingEngine>, String)> {
        self.file_access_context(owner, false)
    }

    fn file_access_context(
        &self,
        owner: &str,
        require_running: bool,
    ) -> MobileResult<(Arc<MobileMessagingEngine>, String)> {
        let active = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("FILE_SCOPE_UNAVAILABLE"))?;
        let runtime = active
            .as_ref()
            .ok_or_else(|| MobileError::messaging("FILE_SCOPE_UNAVAILABLE"))?;
        if require_running
            && runtime.worker.phase().map_err(MobileError::messaging)?
                != MessagingWorkerPhase::Running
        {
            return Err(MobileError::messaging("FILE_SCOPE_UNAVAILABLE"));
        }
        let generation = runtime
            .worker
            .lifecycle_generation()
            .map_err(MobileError::messaging)?;
        Ok((runtime.engine.clone(), format!("{owner}:{generation}")))
    }

    pub(crate) fn active_engine(
        &self,
        station_peer_id: &str,
        actor_ptid: &str,
    ) -> MobileResult<Arc<MobileMessagingEngine>> {
        let engine = self
            .active
            .lock()
            .map_err(|_| MobileError::messaging("mobile messaging runtime lock poisoned"))?
            .as_ref()
            .map(|runtime| runtime.engine.clone())
            .ok_or_else(|| MobileError::messaging("mobile messaging runtime is not active"))?;
        validate_active_scope(&engine, station_peer_id, actor_ptid)?;
        Ok(engine)
    }

    /// Publication shares the active-runtime lock with suspend, resume and
    /// replacement. Pointer identity rejects A→B→A engine reincarnations.
    pub(crate) fn with_live_engine<T, E: Clone>(
        &self,
        engine: &Arc<MobileMessagingEngine>,
        cancelled: E,
        publish: impl FnOnce() -> Result<T, E>,
    ) -> Result<T, E> {
        let active = self.active.lock().map_err(|_| cancelled.clone())?;
        let current = active.as_ref().ok_or_else(|| cancelled.clone())?;
        if !Arc::ptr_eq(&current.engine, engine)
            || current.worker.phase().map_err(|_| cancelled.clone())?
                == MessagingWorkerPhase::Suspended
            || !current.worker.is_active().map_err(|_| cancelled.clone())?
        {
            return Err(cancelled);
        }
        publish()
    }
}

struct WorkerState {
    lifecycle: EngineLifecycleRecord,
    cycle_running: bool,
    wake_pending: bool,
    completed_cycle_id: u64,
    last_result: Option<Result<MessagingWorkerCycleResult, String>>,
    retry_deadline: Option<Instant>,
}

struct WorkerCancellation(AtomicBool);

impl LifecycleCancellation for WorkerCancellation {
    fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

struct MobileMessagingWorker {
    state: Arc<(Mutex<WorkerState>, Condvar)>,
    attachment_transfer_control: Arc<AttachmentTransferControl>,
    cancellation: Arc<WorkerCancellation>,
    fence: EngineFence,
    handle: Option<JoinHandle<()>>,
}

#[derive(Clone)]
pub struct MessagingCycleWaiter {
    state: Arc<(Mutex<WorkerState>, Condvar)>,
}

impl MobileMessagingWorker {
    fn start(
        engine: Arc<MobileMessagingEngine>,
        previous_lifecycle: Option<EngineLifecycleRecord>,
        event_sink: ProjectionEventSink,
    ) -> Result<Self, String> {
        let cancellation = Arc::new(WorkerCancellation(AtomicBool::new(false)));
        let endpoint = CryptoEndpoint::new(
            engine.scope().actor_ptid.clone(),
            engine.scope().device_id.clone(),
        )?;
        let baseline = match previous_lifecycle {
            Some(previous)
                if previous.endpoint == endpoint
                    && previous.station_peer_id == engine.scope().station_peer_id =>
            {
                if matches!(previous.phase, EnginePhase::Inactive | EnginePhase::Failed) {
                    previous
                } else {
                    recover_interrupted_engine(&previous, next_lifecycle_time(&previous))
                        .map_err(|error| error.to_string())?
                }
            }
            _ => EngineLifecycleRecord::inactive(
                endpoint,
                engine.scope().station_peer_id.clone(),
                now_unix_ms(),
            )
            .map_err(|error| error.to_string())?,
        };
        let starting = activate_engine(
            &baseline,
            cancellation.as_ref(),
            next_lifecycle_time(&baseline),
        )
        .map_err(|error| error.to_string())?;
        let active = complete_engine_start(
            &starting,
            starting.fence(),
            engine.runtime_consumer_epoch(),
            next_lifecycle_time(&starting),
        )
        .map_err(|error| error.to_string())?;
        let fence = active.fence();
        let state = Arc::new((
            Mutex::new(WorkerState {
                lifecycle: active,
                cycle_running: false,
                wake_pending: false,
                completed_cycle_id: 0,
                last_result: None,
                retry_deadline: None,
            }),
            Condvar::new(),
        ));
        let thread_state = state.clone();
        let attachment_transfer_control = engine.attachment_transfer_control();
        let thread_engine = engine.clone();
        let thread_cancellation = cancellation.clone();
        let handle = thread::Builder::new()
            .name(format!("mobile-messaging:{}", engine.profile_id()))
            .spawn(move || {
                worker_loop(
                    thread_state,
                    thread_engine,
                    fence,
                    thread_cancellation,
                    event_sink,
                );
            })
            .map_err(|error| {
                cancellation.0.store(true, Ordering::Release);
                format!("start mobile messaging worker: {error}")
            })?;
        Ok(Self {
            state,
            attachment_transfer_control,
            cancellation,
            fence,
            handle: Some(handle),
        })
    }

    fn phase(&self) -> Result<MessagingWorkerPhase, String> {
        let lifecycle = self
            .state
            .0
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?
            .lifecycle
            .clone();
        Ok(presentation_phase(lifecycle.phase))
    }

    fn lifecycle_generation(&self) -> Result<u64, String> {
        self.state
            .0
            .lock()
            .map(|state| state.lifecycle.lifecycle_generation)
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())
    }

    fn is_active(&self) -> Result<bool, String> {
        let handle_running = self
            .handle
            .as_ref()
            .is_some_and(|handle| !handle.is_finished());
        if !handle_running {
            return Ok(false);
        }
        let state = self
            .state
            .0
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        validate_engine_fence(&state.lifecycle, self.fence).map_err(|error| error.to_string())?;
        Ok(!self.cancellation.is_cancelled()
            && matches!(
                state.lifecycle.phase,
                EnginePhase::Active | EnginePhase::Suspended
            ))
    }

    fn wake(&self) -> Result<u64, String> {
        let (state, wake) = self.state.as_ref();
        let mut state = state
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        // A parked engine hands the terminal error (identity recovery) to
        // callers instead of a generic lifecycle-transition failure.
        if state.lifecycle.phase == EnginePhase::Failed {
            return Err(state
                .last_result
                .as_ref()
                .and_then(|result| result.as_ref().err())
                .cloned()
                .unwrap_or_else(|| "mobile messaging engine failed".to_string()));
        }
        validate_active_engine(&state.lifecycle, self.fence, self.cancellation.as_ref())
            .map_err(|error| error.to_string())?;
        let target_cycle = if state.cycle_running {
            state.completed_cycle_id + 2
        } else {
            state.completed_cycle_id + 1
        };
        if !state.wake_pending {
            state.wake_pending = true;
        }
        state.retry_deadline = None;
        wake.notify_all();
        Ok(target_cycle)
    }

    fn suspend(&self) -> Result<(), String> {
        let (state, wake) = self.state.as_ref();
        let mut state = state
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        validate_active_engine(&state.lifecycle, self.fence, self.cancellation.as_ref())
            .map_err(|error| error.to_string())?;
        let consumer_epoch = state.lifecycle.consumer_epoch;
        state.lifecycle = suspend_engine(
            &state.lifecycle,
            self.fence,
            consumer_epoch,
            next_lifecycle_time(&state.lifecycle),
        )
        .map_err(|error| error.to_string())?;
        wake.notify_all();
        while state.cycle_running {
            state = wake
                .wait(state)
                .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        }
        Ok(())
    }

    fn resume(&self) -> Result<(), String> {
        let (state, wake) = self.state.as_ref();
        let mut state = state
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        state.lifecycle = resume_engine(
            &state.lifecycle,
            self.fence,
            self.cancellation.as_ref(),
            next_lifecycle_time(&state.lifecycle),
        )
        .map_err(|error| error.to_string())?;
        state.wake_pending = true;
        state.retry_deadline = None;
        wake.notify_all();
        Ok(())
    }

    fn waiter(&self) -> MessagingCycleWaiter {
        MessagingCycleWaiter {
            state: self.state.clone(),
        }
    }

    fn stop(mut self) -> Result<EngineLifecycleRecord, String> {
        self.request_stop()?;
        self.join_and_complete()
    }

    fn request_stop(&self) -> Result<(), String> {
        self.attachment_transfer_control.request_shutdown();
        self.cancellation.0.store(true, Ordering::Release);
        let (state, wake) = self.state.as_ref();
        let mut state = state
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        log::debug!(
            target: "messaging-lifecycle",
            "stop requested: generation={} phase={:?} completed_cycle={} cycle_running={}",
            state.lifecycle.lifecycle_generation,
            state.lifecycle.phase,
            state.completed_cycle_id,
            state.cycle_running,
        );
        if !matches!(
            state.lifecycle.phase,
            EnginePhase::Inactive | EnginePhase::Stopping
        ) {
            state.lifecycle = begin_engine_stop(
                &state.lifecycle,
                self.fence,
                next_lifecycle_time(&state.lifecycle),
            )
            .map_err(|error| error.to_string())?;
        }
        state.wake_pending = false;
        state.retry_deadline = None;
        wake.notify_all();
        Ok(())
    }

    fn join_and_complete(&mut self) -> Result<EngineLifecycleRecord, String> {
        if let Some(handle) = self.handle.take() {
            handle
                .join()
                .map_err(|_| "mobile messaging worker panicked".to_string())?;
        }
        let mut state = self
            .state
            .0
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        if state.lifecycle.phase != EnginePhase::Inactive {
            state.lifecycle = complete_engine_stop(
                &state.lifecycle,
                self.fence,
                next_lifecycle_time(&state.lifecycle),
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(state.lifecycle.clone())
    }
}

impl MessagingCycleWaiter {
    pub fn wait_for_cycle(&self, cycle_id: u64) -> Result<MessagingWorkerCycleResult, String> {
        let (state, wake) = self.state.as_ref();
        let mut state = state
            .lock()
            .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        while state.completed_cycle_id < cycle_id {
            if matches!(
                state.lifecycle.phase,
                EnginePhase::Inactive | EnginePhase::Stopping | EnginePhase::Failed
            ) {
                log::warn!(
                    target: "messaging-lifecycle",
                    "reconcile interrupted: generation={} phase={:?} requested_cycle={} completed_cycle={} last_error={:?}",
                    state.lifecycle.lifecycle_generation,
                    state.lifecycle.phase,
                    cycle_id,
                    state.completed_cycle_id,
                    state.last_result.as_ref().and_then(|result| result.as_ref().err()),
                );
                return Err("mobile messaging worker stopped before reconcile".to_string());
            }
            state = wake
                .wait(state)
                .map_err(|_| "mobile messaging worker state lock poisoned".to_string())?;
        }
        state
            .last_result
            .clone()
            .unwrap_or_else(|| Err("mobile messaging worker has no cycle result".to_string()))
    }
}

impl Drop for MobileMessagingWorker {
    fn drop(&mut self) {
        if self.handle.is_none() {
            return;
        }
        let _ = self.request_stop();
        let _ = self.join_and_complete();
    }
}

fn worker_loop(
    state: Arc<(Mutex<WorkerState>, Condvar)>,
    engine: Arc<MobileMessagingEngine>,
    fence: EngineFence,
    cancellation: Arc<WorkerCancellation>,
    event_sink: ProjectionEventSink,
) {
    loop {
        let cycle_id = {
            let mut guard = match state.0.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            loop {
                if cancellation.is_cancelled()
                    || matches!(
                        guard.lifecycle.phase,
                        EnginePhase::Inactive | EnginePhase::Stopping | EnginePhase::Failed
                    )
                {
                    return;
                }
                let retry_due = guard
                    .retry_deadline
                    .is_some_and(|deadline| deadline <= Instant::now());
                if guard.lifecycle.phase == EnginePhase::Active && (guard.wake_pending || retry_due)
                {
                    guard.wake_pending = false;
                    guard.retry_deadline = None;
                    guard.cycle_running = true;
                    break guard.completed_cycle_id + 1;
                }
                guard = match guard.retry_deadline {
                    Some(deadline) if guard.lifecycle.phase == EnginePhase::Active => {
                        let timeout = deadline.saturating_duration_since(Instant::now());
                        match state.1.wait_timeout(guard, timeout) {
                            Ok((next, _)) => next,
                            Err(_) => return,
                        }
                    }
                    _ => match state.1.wait(guard) {
                        Ok(next) => next,
                        Err(_) => return,
                    },
                };
            }
        };

        // Local derived-index repair has no network prerequisite. Yield the
        // Store lock between 128-row batches and recheck the lifecycle fence.
        match engine.store().rebuild_search_index_batch() {
            Ok(false) => {
                let mut guard = match state.0.lock() {
                    Ok(guard) => guard,
                    Err(_) => return,
                };
                guard.cycle_running = false;
                if validate_active_engine(&guard.lifecycle, fence, cancellation.as_ref()).is_ok() {
                    guard.wake_pending = true;
                }
                state.1.notify_all();
                continue;
            }
            Ok(true) => {}
            Err(error) => log::warn!(
                target: "messaging-lifecycle",
                "mobile messaging index repair remains pending: {error}"
            ),
        }
        match run_worker_batch(
            &state,
            engine.as_ref(),
            fence,
            cancellation.as_ref(),
            cycle_id,
            &event_sink,
        ) {
            WorkerBatchOutcome::TerminalFailure(error) => {
                log::warn!(
                    target: "messaging-lifecycle",
                    "mobile messaging worker cycle failed terminally; parking the engine: {error}"
                );
                let Ok(mut guard) = state.0.lock() else {
                    return;
                };
                // Park the engine in Failed. Retrying enrollment can never
                // succeed until the actor identity is recovered, and the
                // Failed phase makes the worker loop exit immediately.
                if validate_active_engine(&guard.lifecycle, fence, cancellation.as_ref()).is_ok() {
                    guard.lifecycle = fail_engine(&guard.lifecycle, fence, now_unix_ms())
                        .unwrap_or_else(|_| guard.lifecycle.clone());
                }
                guard.cycle_running = false;
                guard.completed_cycle_id = cycle_id;
                guard.last_result = Some(Err(error));
                guard.wake_pending = false;
                guard.retry_deadline = None;
                state.1.notify_all();
                return;
            }
            WorkerBatchOutcome::Completed {
                mut result,
                has_backlog,
                retry_deadline,
            } => {
                if let Err(error) = &result {
                    log::warn!(
                        target: "messaging-lifecycle",
                        "mobile messaging worker cycle failed: {error}"
                    );
                }
                let mut guard = match state.0.lock() {
                    Ok(guard) => guard,
                    Err(_) => return,
                };
                if let Ok(cycle) = &result {
                    match advance_engine_consumer_epoch(
                        &guard.lifecycle,
                        fence,
                        cycle.drain.consumer_epoch,
                    ) {
                        Ok(lifecycle) => guard.lifecycle = lifecycle,
                        Err(error) => result = Err(error.to_string()),
                    }
                }
                guard.cycle_running = false;
                guard.completed_cycle_id = cycle_id;
                guard.last_result = Some(result);
                if validate_active_engine(&guard.lifecycle, fence, cancellation.as_ref()).is_ok() {
                    guard.wake_pending |= has_backlog;
                    guard.retry_deadline = retry_deadline;
                }
                state.1.notify_all();
            }
        }
    }
}

/// Result of one worker batch: either a normal cycle (retryable failures keep
/// the worker alive) or a terminal failure that parks the engine.
enum WorkerBatchOutcome {
    Completed {
        result: Result<MessagingWorkerCycleResult, String>,
        has_backlog: bool,
        retry_deadline: Option<Instant>,
    },
    TerminalFailure(String),
}

fn run_worker_batch(
    state: &Arc<(Mutex<WorkerState>, Condvar)>,
    engine: &MobileMessagingEngine,
    fence: EngineFence,
    cancellation: &dyn LifecycleCancellation,
    cycle_id: u64,
    event_sink: &ProjectionEventSink,
) -> WorkerBatchOutcome {
    let mut last_result = None;
    let mut retry_deadline = None;
    for _ in 0..MAX_CONTINUATION_CYCLES {
        if !worker_is_running(state, fence, cancellation) {
            break;
        }
        match run_engine_cycle(state, engine, fence, cancellation, cycle_id, event_sink) {
            Ok(Some((result, has_backlog, next_retry))) => {
                retry_deadline = earlier_deadline(retry_deadline, next_retry);
                last_result = Some(Ok(result));
                if !has_backlog {
                    return WorkerBatchOutcome::Completed {
                        result: last_result.expect("worker cycle result exists"),
                        has_backlog: false,
                        retry_deadline,
                    };
                }
            }
            Ok(None) => break,
            Err(error) => {
                let _ = engine.recover_stale_enrollment(&error);
                // The Station rejected enrollment because the actor identity
                // is protected and this device is not enrolled. No retry can
                // succeed until the user completes identity recovery.
                if error.contains(MOBILE_MESSAGING_IDENTITY_RECOVERY_REQUIRED) {
                    return WorkerBatchOutcome::TerminalFailure(error);
                }
                return WorkerBatchOutcome::Completed {
                    result: Err(error),
                    has_backlog: false,
                    retry_deadline: Some(Instant::now() + FAILURE_RETRY_DELAY),
                };
            }
        }
    }
    let has_backlog = last_result.is_some();
    WorkerBatchOutcome::Completed {
        result: last_result.unwrap_or_else(|| Err("mobile messaging worker suspended".to_string())),
        has_backlog,
        retry_deadline,
    }
}

fn run_engine_cycle(
    state: &Arc<(Mutex<WorkerState>, Condvar)>,
    engine: &MobileMessagingEngine,
    fence: EngineFence,
    cancellation: &dyn LifecycleCancellation,
    cycle_id: u64,
    event_sink: &ProjectionEventSink,
) -> Result<Option<(MessagingWorkerCycleResult, bool, Option<Instant>)>, String> {
    // Record the original worker's boundaries without logging message content,
    // credentials, file paths or endpoint identity. An unmatched begin locates
    // in-flight work when reconcile or teardown cannot finish.
    macro_rules! step {
        ($name:literal, $operation:expr) => {{
            let started = Instant::now();
            log::debug!(
                target: "messaging-lifecycle",
                "worker step begin: generation={} cycle={} step={}",
                fence.lifecycle_generation,
                cycle_id,
                $name,
            );
            let result = $operation;
            log::debug!(
                target: "messaging-lifecycle",
                "worker step end: generation={} cycle={} step={} elapsed_ms={} success={}",
                fence.lifecycle_generation,
                cycle_id,
                $name,
                started.elapsed().as_millis(),
                result.is_ok(),
            );
            result
        }};
    }
    let enrollment = step!("enrollment", engine.enroll_pending_device());
    let enrolled_now = enrollment?.is_some();
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let repaired_projection_scopes = step!(
        "conversation-projections",
        engine.hydrate_conversation_projections()
    )?;
    if repaired_projection_scopes > 0 {
        log::info!(
            "mobile messaging restored {repaired_projection_scopes} Conversation projections"
        );
    }
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    step!("prekeys", engine.publish_prekeys())?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    step!("mls-key-packages", engine.publish_mls_key_packages())?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let membership_reprepared = step!("membership", engine.resume_membership_intent_once())?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }

    let now = now_unix_ms();
    let attachment_upload_result = step!(
        "attachment-upload",
        engine.resume_attachment_upload_once(now)
    );
    let attachment_upload_progressed = attachment_upload_result?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let attachment_download_progressed = step!(
        "attachment-download",
        engine.resume_attachment_download_once(now)
    )?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let draft_result = step!("message-draft", engine.resume_message_draft_once(now));
    let draft = draft_result?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let reconciliation = step!(
        "command-reconcile",
        engine.reconcile_submitted_commands_once()
    )?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let interaction_reprepared = step!("interaction", engine.resume_superseded_interaction_once())?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let command_result = step!("command-dispatch", engine.dispatch_command_once());
    let command = command_result?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let station_peer_id = engine.scope().station_peer_id.clone();
    let actor_ptid = engine.scope().actor_ptid.clone();
    let profile_id = engine.profile_id().to_string();
    let projection_sink = event_sink.clone();
    let drain = step!(
        "inbox-drain",
        engine.drain_once_with_observer(Some(Arc::new(move |item| {
            if let Err(error) = projection_sink(MessagingProjectionEvent {
                station_peer_id: station_peer_id.clone(),
                actor_ptid: actor_ptid.clone(),
                profile_id: profile_id.clone(),
                activation_generation: fence.lifecycle_generation,
                cycle_id,
                conversation_id: item.conversation_id.clone(),
                event_id: item.event_id.clone(),
                lane_sequence: item.lane_sequence,
            }) {
                log::warn!("mobile messaging projection event delivery failed: {error}");
            }
        })))
    )?;
    if !worker_is_running(state, fence, cancellation) {
        return Ok(None);
    }
    let attachment_sources_cleaned = step!(
        "attachment-source-cleanup",
        engine.cleanup_completed_attachment_sources()
    )?;
    let delivery_receipt_submitted =
        step!("delivery-receipt", engine.dispatch_delivery_receipt_once())?;
    let device_enrolled = engine.store().pending_device_enrollment()?.is_none();
    let retry_deadline = earlier_deadline(
        draft_retry_deadline(&draft, now),
        command_retry_deadline(&command, now),
    );
    let retry_deadline = earlier_deadline(
        retry_deadline,
        engine
            .next_scheduled_work_at()?
            .map(|next| unix_retry_deadline(next, now)),
    );
    let retry_deadline = earlier_deadline(
        retry_deadline,
        reconciliation_retry_deadline(&reconciliation, now),
    );
    let has_backlog = enrolled_now
        || attachment_upload_progressed
        || attachment_download_progressed
        || attachment_sources_cleaned > 0
        || matches!(draft, MessageDraftResumeProgress::Prepared)
        || membership_reprepared
        || interaction_reprepared
        || reconciliation.has_immediate_follow_up()
        || !matches!(
            command,
            CommandDispatchProgress::Idle | CommandDispatchProgress::RetryScheduled { .. }
        )
        || drain.cursor < drain.lane_head
        || delivery_receipt_submitted;
    Ok(Some((
        MessagingWorkerCycleResult {
            device_enrolled,
            drain,
            delivery_receipt_submitted,
            reconciliation,
            command,
        },
        has_backlog,
        retry_deadline,
    )))
}

fn worker_is_running(
    state: &Arc<(Mutex<WorkerState>, Condvar)>,
    fence: EngineFence,
    cancellation: &dyn LifecycleCancellation,
) -> bool {
    state
        .0
        .lock()
        .map(|state| validate_active_engine(&state.lifecycle, fence, cancellation).is_ok())
        .unwrap_or(false)
}

fn draft_retry_deadline(
    progress: &MessageDraftResumeProgress,
    now_unix_ms: i64,
) -> Option<Instant> {
    match progress {
        MessageDraftResumeProgress::RetryScheduled {
            next_attempt_at_unix_ms,
        } => Some(unix_retry_deadline(*next_attempt_at_unix_ms, now_unix_ms)),
        MessageDraftResumeProgress::Idle
        | MessageDraftResumeProgress::Prepared
        | MessageDraftResumeProgress::Terminalized => None,
    }
}

fn command_retry_deadline(progress: &CommandDispatchProgress, now_unix_ms: i64) -> Option<Instant> {
    match progress {
        CommandDispatchProgress::RetryScheduled {
            next_attempt_at_unix_ms,
            ..
        } => Some(unix_retry_deadline(*next_attempt_at_unix_ms, now_unix_ms)),
        _ => None,
    }
}

fn reconciliation_retry_deadline(
    progress: &CommandReconciliationProgress,
    now_unix_ms: i64,
) -> Option<Instant> {
    progress
        .next_reconciliation_at_unix_ms()
        .map(|next| unix_retry_deadline(next, now_unix_ms))
}

fn unix_retry_deadline(next_attempt_at_unix_ms: i64, now_unix_ms: i64) -> Instant {
    Instant::now()
        + Duration::from_millis(next_attempt_at_unix_ms.saturating_sub(now_unix_ms).max(0) as u64)
}

fn earlier_deadline(left: Option<Instant>, right: Option<Instant>) -> Option<Instant> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.min(right)),
        (Some(deadline), None) | (None, Some(deadline)) => Some(deadline),
        (None, None) => None,
    }
}

fn validate_active_scope(
    engine: &MobileMessagingEngine,
    station_peer_id: &str,
    actor_ptid: &str,
) -> MobileResult<()> {
    if engine.scope().station_peer_id != station_peer_id.trim()
        || engine.scope().actor_ptid != actor_ptid.trim()
    {
        return Err(MobileError::messaging(
            "mobile messaging runtime account scope mismatch",
        ));
    }
    Ok(())
}

fn status_for_active(runtime: &ActiveMessagingRuntime) -> Result<MessagingRuntimeStatus, String> {
    if !runtime.worker.is_active()? {
        return Err("mobile messaging worker terminated".to_string());
    }
    let engine = runtime.engine.as_ref();
    let (lane_sequence, consumer_epoch) = MessagingRepository::lane_checkpoint(engine.store())?;
    Ok(MessagingRuntimeStatus {
        active: true,
        profile_id: Some(engine.profile_id().to_string()),
        station_peer_id: Some(engine.scope().station_peer_id.clone()),
        station_origin: Some(engine.scope().station_origin.clone()),
        actor_ptid: Some(engine.scope().actor_ptid.clone()),
        device_id: Some(engine.scope().device_id.clone()),
        device_enrolled: engine.store().pending_device_enrollment()?.is_none(),
        lane_sequence,
        consumer_epoch,
        conversation_count: engine.conversations()?.len(),
        activation_generation: runtime.worker.lifecycle_generation()?,
        worker_phase: runtime.worker.phase()?,
    })
}

fn presentation_phase(phase: EnginePhase) -> MessagingWorkerPhase {
    match phase {
        EnginePhase::Starting | EnginePhase::Active => MessagingWorkerPhase::Running,
        EnginePhase::Suspended => MessagingWorkerPhase::Suspended,
        EnginePhase::Inactive | EnginePhase::Stopping | EnginePhase::Failed => {
            MessagingWorkerPhase::Stopping
        }
    }
}

fn next_lifecycle_time(record: &EngineLifecycleRecord) -> i64 {
    now_unix_ms().max(record.updated_at_unix_ms.saturating_add(1))
}

fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub(crate) fn profile_id(station_peer_id: &str, actor_ptid: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(station_peer_id.as_bytes());
    hasher.update([0x1f]);
    hasher.update(actor_ptid.as_bytes());
    hex_bytes(&hasher.finalize())
}

fn database_path(data_root: &Path, profile_id: &str) -> MobileResult<PathBuf> {
    let directory = data_root.join("messaging");
    std::fs::create_dir_all(&directory).map_err(|error| {
        MobileError::messaging(format!("create mobile messaging data directory: {error}"))
    })?;
    Ok(directory.join(format!("{profile_id}.sqlite3")))
}

fn load_or_create_database_key(
    storage: &SecureStorage,
    profile_id: &str,
) -> MobileResult<Zeroizing<[u8; 32]>> {
    let key_name = format!("{DATABASE_KEY_PREFIX}.{profile_id}");
    if let Some(encoded) = storage.get(&key_name)? {
        let decoded = B64.decode(encoded.trim()).map_err(|error| {
            MobileError::messaging(format!("decode mobile messaging database key: {error}"))
        })?;
        let key = decoded.try_into().map_err(|value: Vec<u8>| {
            MobileError::messaging(format!(
                "mobile messaging database key has invalid length: {}",
                value.len()
            ))
        })?;
        return Ok(Zeroizing::new(key));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(key.as_mut());
    storage.set(&key_name, &B64.encode(key.as_slice()))?;
    Ok(key)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "acceptance-harness")]
    fn archive_observer_scope() -> AcceptanceArchiveScope {
        AcceptanceArchiveScope {
            profile_id: "profile-1".into(),
            station_peer_id: "station-1".into(),
            station_origin: "https://station.example".into(),
            actor_ptid: "ptid:alice".into(),
            device_id: "mobile-device-1".into(),
            session_id: "session-1".into(),
            lifecycle_generation: 1,
            os_generation: 1,
        }
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_pending_scope_reads_a_failed_retained_engine_without_arming() {
        let path = temp_database("archive-pending-scope");
        let engine = Arc::new(
            MobileMessagingEngine::open(
                &path,
                "profile-1".into(),
                "station-1".into(),
                "https://station.example".into(),
                "ptid:alice".into(),
                "mobile-device-1".into(),
                &[7; 32],
                [8; 32],
                1,
                "unit-token".into(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap(),
        );
        let runtime = MobileMessagingRuntime::default();
        let scope = archive_observer_scope();
        assert_eq!(
            runtime
                .acceptance_archive_pending_engine(scope.clone())
                .unwrap(),
            None
        );
        let worker = idle_worker();
        {
            let mut state = worker.state.0.lock().unwrap();
            state.lifecycle = fail_engine(&state.lifecycle, worker.fence, 4).unwrap();
        }
        assert!(!worker.is_active().unwrap());
        *runtime.active.lock().unwrap() = Some(ActiveMessagingRuntime {
            engine: engine.clone(),
            worker,
        });
        assert!(runtime.status().is_err());
        let observed = runtime
            .acceptance_archive_pending_engine(scope.clone())
            .unwrap()
            .unwrap();
        assert_eq!(observed.capture_phase, "pending_engine_before_restore");
        assert_eq!(observed.activation_generation, 1);
        assert!(!observed.device_enrolled);
        assert_eq!(observed.device_id, engine.scope().device_id);
        assert_eq!(observed.station_origin, engine.scope().station_origin);
        assert!(runtime.archive_observation.lock().unwrap().is_none());
        let json = serde_json::to_value(AcceptanceArchiveOutput::PendingEngine(observed)).unwrap();
        assert_eq!(json["capturePhase"], "pending_engine_before_restore");
        assert!(json.get("sessionId").is_none());
        assert!(json.get("rows").is_none());
        for field in ["profile", "station", "origin", "actor", "device"] {
            let mut wrong = scope.clone();
            match field {
                "profile" => wrong.profile_id.push('x'),
                "station" => wrong.station_peer_id.push('x'),
                "origin" => wrong.station_origin.push('x'),
                "actor" => wrong.actor_ptid.push('x'),
                _ => wrong.device_id.push('x'),
            }
            assert!(
                runtime.acceptance_archive_pending_engine(wrong).is_err(),
                "{field}"
            );
        }
        {
            let active = runtime.active.lock().unwrap();
            active
                .as_ref()
                .unwrap()
                .worker
                .state
                .0
                .lock()
                .unwrap()
                .lifecycle
                .lifecycle_generation = 0;
        }
        assert!(runtime
            .acceptance_archive_pending_engine(scope.clone())
            .is_err());
        engine
            .store()
            .complete_device_enrollment("mobile-device-1")
            .unwrap();
        assert!(runtime.acceptance_archive_pending_engine(scope).is_err());
        assert!(runtime.archive_observation.lock().unwrap().is_none());
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_source_reads_persisted_rows_without_arming_or_consuming_restore() {
        let path = temp_database("archive-source");
        let engine = Arc::new(
            MobileMessagingEngine::open(
                &path,
                "profile-1".into(),
                "station-1".into(),
                "https://station.example".into(),
                "ptid:alice".into(),
                "mobile-device-1".into(),
                &[7; 32],
                [8; 32],
                1,
                "unit-token".into(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap(),
        );
        let runtime = MobileMessagingRuntime::default();
        *runtime.active.lock().unwrap() = Some(ActiveMessagingRuntime {
            engine: engine.clone(),
            worker: idle_worker(),
        });
        let scope = archive_observer_scope();
        let selection = super::super::adapter::AcceptanceArchiveSelection {
            conversation_id: "selected".into(),
            message_ids: vec!["selected-message".into()],
        };
        assert!(runtime
            .acceptance_archive_source(scope.clone(), selection.clone())
            .is_err());
        assert!(runtime.archive_observation.lock().unwrap().is_none());
        engine
            .store()
            .execute_storage_test_sql(
                "INSERT INTO messaging_authority_heads VALUES ('selected', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_authority_events VALUES ('selected', 'selected-event', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_messages(
               conversation_id, event_id, event_sequence, message_id, sender_ptid,
               sender_device_id, plaintext, delivery_state, committed_at_unix_ms,
               created_at_unix_ms
             ) VALUES ('selected', 'selected-event', 1, 'selected-message',
               'ptid:alice', 'original-device', 'before', 'restored', 1, 1)",
            )
            .unwrap();
        let baseline = runtime
            .acceptance_archive_source(scope.clone(), selection.clone())
            .unwrap()
            .unwrap();
        assert_eq!(baseline.capture_phase, "source_persisted_before_backup");
        assert_eq!(baseline.rows.messages.len(), 1);
        assert!(runtime.archive_observation.lock().unwrap().is_none());
        let mut stale = scope.clone();
        stale.device_id.push('x');
        assert!(runtime
            .acceptance_archive_source(stale, selection.clone())
            .is_err());
        engine
            .store()
            .execute_storage_test_sql(
                "UPDATE messaging_messages SET plaintext = 'after'",
            )
            .unwrap();
        let next = runtime
            .acceptance_archive_source(scope.clone(), selection.clone())
            .unwrap()
            .unwrap();
        assert_ne!(baseline.rows, next.rows);
        runtime
            .arm_acceptance_archive_observation(scope.clone(), selection.clone())
            .unwrap();
        assert!(runtime
            .acceptance_archive_source(scope.clone(), selection)
            .is_err());
        assert!(runtime.archive_observation.lock().unwrap().is_some());
        let read = runtime
            .begin_acceptance_archive_read(scope.clone())
            .unwrap();
        runtime
            .cancel_acceptance_archive_observation(&scope)
            .unwrap();
        assert_eq!(
            tauri::async_runtime::block_on(read.wait(Duration::from_secs(1)))
                .unwrap_err()
                .message,
            "ARCHIVE_OBSERVATION_CANCELLED"
        );
        runtime.deactivate("station-1", "ptid:alice").unwrap();
        drop(engine);
        std::fs::remove_file(path).unwrap();
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_scope_mismatch_and_cancel_discard_the_slot() {
        let path = temp_database("archive-observer");
        let engine = Arc::new(
            MobileMessagingEngine::open(
                &path,
                "profile-1".into(),
                "station-1".into(),
                "https://station.example".into(),
                "ptid:alice".into(),
                "mobile-device-1".into(),
                &[7; 32],
                [8; 32],
                1,
                "unit-token".into(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap(),
        );
        let runtime = MobileMessagingRuntime::default();
        *runtime.active.lock().unwrap() = Some(ActiveMessagingRuntime {
            engine,
            worker: idle_worker(),
        });
        let selection = super::super::adapter::AcceptanceArchiveSelection {
            conversation_id: "selected".into(),
            message_ids: vec!["selected-message".into()],
        };
        let scope = archive_observer_scope();
        for field in 0..8 {
            runtime
                .arm_acceptance_archive_observation(scope.clone(), selection.clone())
                .unwrap();
            let read = runtime
                .begin_acceptance_archive_read(scope.clone())
                .unwrap();
            assert!(runtime.archive_observation.lock().unwrap().is_some());
            let mut wrong = scope.clone();
            match field {
                0 => wrong.profile_id.push('x'),
                1 => wrong.station_peer_id.push('x'),
                2 => wrong.station_origin.push('x'),
                3 => wrong.actor_ptid.push('x'),
                4 => wrong.device_id.push('x'),
                5 => wrong.session_id.push('x'),
                6 => wrong.lifecycle_generation += 1,
                _ => wrong.os_generation += 1,
            }
            assert!(runtime.begin_acceptance_archive_read(wrong).is_err());
            assert!(runtime.archive_observation.lock().unwrap().is_none());
            assert_eq!(
                tauri::async_runtime::block_on(read.wait(Duration::from_secs(1)))
                    .unwrap_err()
                    .message,
                "ARCHIVE_OBSERVATION_CANCELLED"
            );
        }
        runtime
            .arm_acceptance_archive_observation(scope.clone(), selection.clone())
            .unwrap();
        runtime
            .cancel_acceptance_archive_observation(&scope)
            .unwrap();
        assert!(runtime
            .begin_acceptance_archive_read(scope.clone())
            .is_err());
        runtime
            .arm_acceptance_archive_observation(scope, selection)
            .unwrap();
        runtime.deactivate("station-1", "ptid:alice").unwrap();
        assert!(runtime.archive_observation.lock().unwrap().is_none());
        std::fs::remove_file(path).unwrap();
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_observer_capture_is_once_and_cannot_be_repaired_by_later_rows() {
        let path = temp_database("archive-observer-once");
        let store = super::super::adapter::MobileMessagingStore::open(&path, &[7; 32]).unwrap();
        let mut observation = AcceptanceArchiveObservation {
            scope: archive_observer_scope(),
            selection: super::super::adapter::AcceptanceArchiveSelection {
                conversation_id: "selected".into(),
                message_ids: vec!["selected-message".into()],
            },
            readback: None,
            reader: None,
        };
        observation.capture(&store);
        let first = observation.readback.clone().unwrap();
        assert!(first.is_err());
        store
            .execute_storage_test_sql(
                "INSERT INTO messaging_authority_heads VALUES ('selected', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_authority_events VALUES ('selected', 'selected-event', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_messages(
               conversation_id, event_id, event_sequence, message_id, sender_ptid,
               sender_device_id, plaintext, delivery_state, committed_at_unix_ms,
               created_at_unix_ms
             ) VALUES ('selected', 'selected-event', 1, 'selected-message',
               'ptid:alice', 'original-device', 'before', 'restored', 1, 1)",
            )
            .unwrap();
        assert!(store
            .observe_selected_archive(&observation.selection)
            .is_ok());
        observation.capture(&store);
        assert_eq!(observation.readback.as_ref().unwrap(), &first);
        observation.readback = None;
        observation.capture(&store);
        let committed = observation.readback.clone().unwrap().unwrap();
        store
            .execute_storage_test_sql(
                "UPDATE messaging_messages SET plaintext = 'after'",
            )
            .unwrap();
        assert_ne!(
            store
                .observe_selected_archive(&observation.selection)
                .unwrap(),
            committed.rows
        );
        observation.capture(&store);
        assert_eq!(observation.readback.unwrap().unwrap(), committed);
        drop(store);
        std::fs::remove_file(path).unwrap();
    }

    #[cfg(feature = "acceptance-harness")]
    fn archive_wait_runtime(
        name: &str,
    ) -> (MobileMessagingRuntime, Arc<MobileMessagingEngine>, PathBuf) {
        let path = temp_database(name);
        let engine = Arc::new(
            MobileMessagingEngine::open(
                &path,
                "profile-1".into(),
                "station-1".into(),
                "https://station.example".into(),
                "ptid:alice".into(),
                "mobile-device-1".into(),
                &[7; 32],
                [8; 32],
                1,
                "unit-token".into(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap(),
        );
        let runtime = MobileMessagingRuntime::default();
        *runtime.active.lock().unwrap() = Some(ActiveMessagingRuntime {
            engine: engine.clone(),
            worker: idle_worker(),
        });
        runtime
            .arm_acceptance_archive_observation(
                archive_observer_scope(),
                super::super::adapter::AcceptanceArchiveSelection {
                    conversation_id: "selected".into(),
                    message_ids: vec!["selected-message".into()],
                },
            )
            .unwrap();
        (runtime, engine, path)
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_read_waits_for_original_capture_without_holding_runtime_locks() {
        let (runtime, engine, path) = archive_wait_runtime("archive-wait");
        let mut read = runtime
            .begin_acceptance_archive_read(archive_observer_scope())
            .unwrap();
        assert!(matches!(
            read.receiver.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        ));
        assert!(runtime
            .begin_acceptance_archive_read(archive_observer_scope())
            .is_err());
        engine
            .store()
            .execute_storage_test_sql(
                "INSERT INTO messaging_authority_heads VALUES ('selected', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_authority_events VALUES ('selected', 'selected-event', 1,
               X'0707070707070707070707070707070707070707070707070707070707070707', 1);
             INSERT INTO messaging_messages(
               conversation_id, event_id, event_sequence, message_id, sender_ptid,
               sender_device_id, plaintext, delivery_state, committed_at_unix_ms,
               created_at_unix_ms
             ) VALUES ('selected', 'selected-event', 1, 'selected-message',
               'ptid:alice', 'original-device', 'before', 'restored', 1, 1)",
            )
            .unwrap();
        let captured = {
            let _active = runtime.active.lock().unwrap();
            let mut slot = runtime.archive_observation.lock().unwrap();
            let observation = slot.as_mut().unwrap();
            observation.capture(engine.store());
            let captured = observation.readback.clone().unwrap().unwrap();
            assert!(observation.publish());
            *slot = None;
            captured
        };
        // Activation/reconciliation cannot repair or change the already sent snapshot.
        runtime.clear_acceptance_archive_observation().unwrap();
        engine
            .store()
            .execute_storage_test_sql(
                "UPDATE messaging_messages SET plaintext = 'later'",
            )
            .unwrap();
        let result = tauri::async_runtime::block_on(read.wait(Duration::from_secs(1)))
            .unwrap()
            .unwrap();
        assert_eq!(result, captured);
        assert_ne!(
            result.rows,
            engine
                .store()
                .observe_selected_archive(&super::super::adapter::AcceptanceArchiveSelection {
                    conversation_id: "selected".into(),
                    message_ids: vec!["selected-message".into()],
                })
                .unwrap()
        );
        assert!(runtime
            .begin_acceptance_archive_read(archive_observer_scope())
            .is_err());
        runtime.deactivate("station-1", "ptid:alice").unwrap();
        drop(engine);
        std::fs::remove_file(path).unwrap();
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn archive_read_failure_cancellation_and_timeout_release_the_reservation() {
        for mode in [
            "restore-failure",
            "deactivate",
            "timeout",
            "drop",
            "capture-failure",
        ] {
            let (runtime, engine, path) = archive_wait_runtime(mode);
            let read = runtime
                .begin_acceptance_archive_read(archive_observer_scope())
                .unwrap();
            match mode {
                "restore-failure" => runtime.clear_acceptance_archive_observation().unwrap(),
                "deactivate" => {
                    runtime.deactivate("station-1", "ptid:alice").unwrap();
                }
                "capture-failure" => {
                    let mut slot = runtime.archive_observation.lock().unwrap();
                    let observation = slot.as_mut().unwrap();
                    observation.capture(engine.store());
                    assert!(observation.publish());
                    *slot = None;
                }
                _ => {}
            }
            if mode == "drop" {
                drop(read);
            } else {
                let error = tauri::async_runtime::block_on(read.wait(Duration::ZERO)).unwrap_err();
                match mode {
                    "timeout" => assert_eq!(error.message, "ARCHIVE_OBSERVATION_TIMEOUT"),
                    "capture-failure" => assert_ne!(error.message, "ARCHIVE_OBSERVATION_TIMEOUT"),
                    _ => assert_eq!(error.message, "ARCHIVE_OBSERVATION_CANCELLED"),
                }
            }
            assert!(runtime.archive_observation.lock().unwrap().is_none());
            runtime.deactivate("station-1", "ptid:alice").unwrap();
            drop(engine);
            std::fs::remove_file(path).unwrap();
        }
    }

    #[cfg(feature = "acceptance-harness")]
    #[test]
    fn dropping_cancelled_read_does_not_clear_a_new_reservation() {
        let (runtime, engine, path) = archive_wait_runtime("archive-read-replacement");
        let old_read = runtime
            .begin_acceptance_archive_read(archive_observer_scope())
            .unwrap();
        runtime
            .cancel_acceptance_archive_observation(&archive_observer_scope())
            .unwrap();
        runtime
            .arm_acceptance_archive_observation(
                archive_observer_scope(),
                super::super::adapter::AcceptanceArchiveSelection {
                    conversation_id: "selected".into(),
                    message_ids: vec!["selected-message".into()],
                },
            )
            .unwrap();
        let new_read = runtime
            .begin_acceptance_archive_read(archive_observer_scope())
            .unwrap();
        drop(old_read);
        assert!(runtime.archive_observation.lock().unwrap().is_some());
        drop(new_read);
        assert!(runtime.archive_observation.lock().unwrap().is_none());
        runtime.deactivate("station-1", "ptid:alice").unwrap();
        drop(engine);
        std::fs::remove_file(path).unwrap();
    }

    fn discard_events() -> ProjectionEventSink {
        Arc::new(|_| Ok(()))
    }

    fn temp_database(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "peers-mobile-messaging-runtime-{name}-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    fn idle_worker() -> MobileMessagingWorker {
        let cancellation = Arc::new(WorkerCancellation(AtomicBool::new(false)));
        let inactive = EngineLifecycleRecord::inactive(
            CryptoEndpoint::new("ptid:alice", "mobile-device-1").unwrap(),
            "station-1",
            1,
        )
        .unwrap();
        let starting = activate_engine(&inactive, cancellation.as_ref(), 2).unwrap();
        let active = complete_engine_start(&starting, starting.fence(), 0, 3).unwrap();
        let fence = active.fence();
        MobileMessagingWorker {
            state: Arc::new((
                Mutex::new(WorkerState {
                    lifecycle: active,
                    cycle_running: false,
                    wake_pending: false,
                    completed_cycle_id: 4,
                    last_result: None,
                    retry_deadline: None,
                }),
                Condvar::new(),
            )),
            attachment_transfer_control: Arc::new(AttachmentTransferControl::new()),
            cancellation,
            fence,
            handle: None,
        }
    }

    #[test]
    fn worker_wakes_are_coalesced_and_lifecycle_is_explicit() {
        let worker = idle_worker();
        assert_eq!(worker.wake().unwrap(), 5);
        assert_eq!(worker.wake().unwrap(), 5);

        {
            let mut state = worker.state.0.lock().unwrap();
            state.wake_pending = false;
            state.cycle_running = true;
        }
        assert_eq!(worker.wake().unwrap(), 6);
        assert_eq!(worker.wake().unwrap(), 6);

        {
            let mut state = worker.state.0.lock().unwrap();
            state.cycle_running = false;
        }
        worker.suspend().unwrap();
        assert_eq!(worker.phase().unwrap(), MessagingWorkerPhase::Suspended);
        worker.resume().unwrap();
        assert_eq!(worker.phase().unwrap(), MessagingWorkerPhase::Running);
    }

    #[test]
    fn retry_deadlines_preserve_the_earliest_due_work() {
        let now = now_unix_ms();
        let draft = draft_retry_deadline(
            &MessageDraftResumeProgress::RetryScheduled {
                next_attempt_at_unix_ms: now + 2_000,
            },
            now,
        )
        .unwrap();
        let command = command_retry_deadline(
            &CommandDispatchProgress::RetryScheduled {
                command_id: "command-1".to_string(),
                next_attempt_at_unix_ms: now + 5_000,
            },
            now,
        )
        .unwrap();
        assert_eq!(earlier_deadline(Some(draft), Some(command)), Some(draft));
    }

    #[test]
    fn home_pending_reconciliation_waits_for_its_bounded_deadline() {
        let now = now_unix_ms();
        let reconciliation = CommandReconciliationProgress::Reconciled {
            command_count: 1,
            transition_count: 0,
            retry_count: 0,
            next_reconciliation_at_unix_ms: Some(now + 1_000),
            terminal_membership_conversations: Vec::new(),
        };

        assert!(!reconciliation.has_immediate_follow_up());
        assert!(reconciliation_retry_deadline(&reconciliation, now).is_some());
    }

    #[test]
    fn activation_is_idempotent_only_for_the_same_account_scope() {
        let runtime = MobileMessagingRuntime::default();
        let path = temp_database("scope");
        let first = runtime
            .activate_with_material(
                &path,
                "profile-1".to_string(),
                "station-1".to_string(),
                "https://station.example".to_string(),
                "ptid:alice".to_string(),
                "mobile-device-1".to_string(),
                &[7; 32],
                [8; 32],
                1,
                "token-1".to_string(),
                discard_events(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap();
        assert!(first.active);
        assert_eq!(first.actor_ptid.as_deref(), Some("ptid:alice"));

        let repeated = runtime
            .activate_with_material(
                &path,
                "profile-1".to_string(),
                "station-1".to_string(),
                "https://station.example".to_string(),
                "ptid:alice".to_string(),
                "mobile-device-1".to_string(),
                &[7; 32],
                [8; 32],
                1,
                "token-2".to_string(),
                discard_events(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap();
        assert_eq!(repeated.profile_id, first.profile_id);
        assert_eq!(repeated.activation_generation, first.activation_generation);

        let refreshed_origin = runtime
            .activate_with_material(
                &path,
                "profile-1".to_string(),
                "station-1".to_string(),
                "https://station-new.example".to_string(),
                "ptid:alice".to_string(),
                "mobile-device-1".to_string(),
                &[7; 32],
                [8; 32],
                1,
                "token-3".to_string(),
                discard_events(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap();
        assert_eq!(
            refreshed_origin.activation_generation,
            first.activation_generation + 1
        );
        assert_eq!(
            refreshed_origin.station_origin.as_deref(),
            Some("https://station-new.example")
        );
        assert!(runtime
            .activate_with_material(
                &temp_database("other"),
                "profile-2".to_string(),
                "station-1".to_string(),
                "https://station.example".to_string(),
                "ptid:bob".to_string(),
                "mobile-device-2".to_string(),
                &[9; 32],
                [10; 32],
                1,
                "token-4".to_string(),
                discard_events(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .is_err());
        assert!(runtime.deactivate("station-1", "ptid:bob").is_err());
        assert!(
            !runtime
                .deactivate("station-1", "ptid:alice")
                .unwrap()
                .active
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn reopening_worker_does_not_inherit_the_durable_consumer_epoch() {
        let path = temp_database("consumer-epoch-restart");
        let open = || {
            MobileMessagingEngine::open(
                &path,
                "profile-1".to_string(),
                "station-1".to_string(),
                "https://station.example".to_string(),
                "ptid:alice".to_string(),
                "mobile-device-1".to_string(),
                &[11; 32],
                [12; 32],
                1,
                "token-1".to_string(),
                &crate::messaging::engine::NoopSeedBackup,
                crate::messaging::engine::noop_prekey_backup(),
            )
            .unwrap()
        };
        let first = open();
        let hash = [7; 32];
        first
            .store()
            .persist_claimed_item(
                "item-1",
                "event-1",
                "conversation-1",
                1,
                40,
                &hash,
                b"payload",
                10,
            )
            .unwrap();
        first
            .store()
            .commit_rejected_endpoint_payload(
                &messaging_core::contracts::RejectedItemReceiveCommit {
                    item_id: "item-1",
                    event_id: "event-1",
                    conversation_id: "conversation-1",
                    lane_sequence: 1,
                    consumer_epoch: 40,
                    payload_sha256: &hash,
                    reject_code: "PAYLOAD_INVALID",
                    reject_detail: "fixture",
                    receipt_id: "receipt-1",
                    receipt_bytes: b"receipt",
                    rejected_at_unix_ms: 11,
                },
            )
            .unwrap();
        drop(first);

        let reopened = Arc::new(open());
        assert_eq!(reopened.store().lane_checkpoint().unwrap(), (1, 40));
        let worker =
            MobileMessagingWorker::start(reopened.clone(), None, discard_events()).unwrap();
        let lifecycle = worker.state.0.lock().unwrap().lifecycle.clone();
        assert_eq!(lifecycle.consumer_epoch, 0);
        let advanced = advance_engine_consumer_epoch(&lifecycle, worker.fence, 1).unwrap();
        assert_eq!(advanced.consumer_epoch, 1);
        assert!(advance_engine_consumer_epoch(&advanced, worker.fence, 0).is_err());
        assert_eq!(reopened.store().lane_checkpoint().unwrap(), (1, 40));
        assert!(reopened
            .store()
            .consumption_marker_matches("item-1", &hash)
            .unwrap());
        worker.stop().unwrap();
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn reopening_profile_preserves_mls_signing_identity() {
        let path = temp_database("restart");
        let key = [11; 32];
        let first = MobileMessagingEngine::open(
            &path,
            "profile-1".to_string(),
            "station-1".to_string(),
            "https://station.example".to_string(),
            "ptid:alice".to_string(),
            "mobile-device-1".to_string(),
            &key,
            [12; 32],
            1,
            "token-1".to_string(),
            &crate::messaging::engine::NoopSeedBackup,
            crate::messaging::engine::noop_prekey_backup(),
        )
        .unwrap();
        let first_device_id = first.scope().device_id.clone();
        let first_identity_state = first.store().load_mls_actor_identity().unwrap().unwrap().2;
        drop(first);

        let reopened = MobileMessagingEngine::open(
            &path,
            "profile-1".to_string(),
            "station-1".to_string(),
            "https://station.example".to_string(),
            "ptid:alice".to_string(),
            "mobile-device-1".to_string(),
            &key,
            [12; 32],
            1,
            "token-2".to_string(),
            &crate::messaging::engine::NoopSeedBackup,
            crate::messaging::engine::noop_prekey_backup(),
        )
        .unwrap();
        assert_eq!(reopened.scope().device_id, first_device_id);
        assert_eq!(
            reopened
                .store()
                .load_mls_actor_identity()
                .unwrap()
                .unwrap()
                .2,
            first_identity_state
        );
        let _ = std::fs::remove_file(path);
    }
}
