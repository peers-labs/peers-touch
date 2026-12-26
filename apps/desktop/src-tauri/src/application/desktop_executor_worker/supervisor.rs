use super::local_executor::LocalCapabilityExecutor;
use super::station_transport::{
    CapabilityNegativeControl, CapabilityNegativeControlStationFact, CapabilityStationTransport,
};
use super::workspace_choices;
use super::workspace_grants;
use crate::application::station_runtime::client::{StationClient, StationRequestScope};
use crate::application::{oauth2, tools};
use crate::domain::identity::ActiveSession;
use crate::model::agent::{
    CapabilityAcceptanceScenarioFamily, CapabilityConstraints, CapabilityPermissionKind,
    CapabilityPermissionState, ClientCapability, ClientCapabilityAdvertisement,
    ClientCapabilityExecutionState, ClientCapabilityLease, ClientCapabilityLeaseRevokeReason,
    ClientCapabilityReceipt, ClientCapabilityReceiptStatus, ClientCapabilityRequest,
    ClientPlatform,
};
use crate::state::AppState;
use client_capability_core::fenced_executor::{
    receipt_recovery_lease, CapabilityContract, ConsumeOutcome, ExecutionLease, FencedExecutor,
    ReceiptReporter, ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
    ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE, ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
    ACCEPTANCE_WORKER_INTERRUPTED, STATION_TAKEOVER_REQUIRED,
};
use client_capability_core::receipt_ledger::{ReceiptLedger, ToolCallSideEffectCount};
use client_capability_core::receipt_reporter::LiveReceiptReporter;
use client_capability_core::resource_registry::ResourceRegistry;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, AtomicU8, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const ACCEPTANCE_BARRIER_REVOKE_DISPATCH_RACE: &str = "revoke-dispatch-race";
const ACCEPTANCE_BARRIER_CANCEL_BEFORE_CLEANUP: &str = "cancel-before-cleanup";
const ACCEPTANCE_BARRIER_BUSINESS_LEASE_TERMINAL: &str = "business-lease-before-terminal";
const ACCEPTANCE_BARRIER_DEADLINE_BEFORE_TERMINAL: &str = "execution-deadline-before-terminal";
const ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL: &str = "receipt-recovery-before-terminal";
const ACCEPTANCE_BARRIER_STALE_FENCE_BEFORE_EVENT: &str = "stale-fence-before-event";
const ACCEPTANCE_RECOVERY_RESTART_REQUIRED: &str =
    "CAPABILITY_ACCEPTANCE_RECOVERY_RESTART_REQUIRED";

const POLL_INTERVAL: Duration = Duration::from_millis(500);
const PULL_LIMIT: u32 = 32;
const RENEW_BEFORE_EXPIRY_MS: i64 = 60_000;
const MAX_ARGUMENT_BYTES: usize = 64 * 1024;
const MAX_RESULT_BYTES: u64 = 256 * 1024;
const NEGATIVE_CONTROL_TIMEOUT: Duration = Duration::from_secs(30);
const LEASE_EXPIRED_NEGATIVE_CONTROL_TIMEOUT: Duration = Duration::from_secs(6 * 60);
const LEASE_EXPIRY_SETTLE_DELAY_MS: i64 = 250;

pub struct CapabilityWorkerSupervisor {
    state: Arc<AppState>,
    surface: ClientSurface,
    app: Mutex<Option<tauri::AppHandle>>,
    stopping: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
    snapshot: Arc<Mutex<Vec<CapabilityWorkerSnapshot>>>,
    negative_controls: Arc<Mutex<VecDeque<CapabilityNegativeControlRequest>>>,
    /// Per actor/device project root selected for the current capability
    /// session. Absent key means the private provisioned sandbox root.
    desired_roots: Arc<Mutex<HashMap<String, PathBuf>>>,
    /// Per actor/device machine-local shell authorization handle, shared with
    /// the live executor so a user change applies without re-registering.
    shell_modes: Arc<Mutex<HashMap<String, Arc<AtomicU8>>>>,
    workspace_requests: Arc<Mutex<VecDeque<WorkspaceActivationRequest>>>,
    acceptance_hooks: Arc<Mutex<HashMap<String, ExecutorAcceptanceHook>>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClientSurface {
    Desktop,
}

impl ClientSurface {
    fn from_environment() -> Self {
        Self::Desktop
    }

    fn platform(self) -> ClientPlatform {
        ClientPlatform::Desktop
    }

    fn connection_prefix(self) -> &'static str {
        "desktop"
    }

    fn starts_automatically(self) -> bool {
        true
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CapabilityWorkerSnapshot {
    pub actor_ptid: String,
    pub device_id: String,
    pub capability_session_id: String,
    pub lease_id: String,
    pub lease_revision: u64,
    pub capability_set_hash: String,
    pub platform: i32,
    pub capability_ids: Vec<String>,
    pub local_execution_attempt_count: u64,
    pub local_side_effect_count: u64,
    pub tool_call_side_effect_counts: Vec<ToolCallSideEffectCount>,
    pub expires_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ExecutorAcceptanceHook {
    scenario_handle: String,
    barrier: String,
    family: CapabilityAcceptanceScenarioFamily,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RequestedCapabilityNegativeControl {
    Unsupported,
    Unauthorized,
    SignatureTamper,
    SchemaMismatch,
    CrossDevice,
    LeasePause,
    LeaseExpired,
    PermissionDenied,
    PermissionGranted,
}

impl RequestedCapabilityNegativeControl {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unsupported => "unsupported",
            Self::Unauthorized => "unauthorized",
            Self::SignatureTamper => "signatureTamper",
            Self::SchemaMismatch => "schemaMismatch",
            Self::CrossDevice => "crossDevice",
            Self::LeasePause => "leasePause",
            Self::LeaseExpired => "leaseExpired",
            Self::PermissionDenied => "permissionDenied",
            Self::PermissionGranted => "permissionGranted",
        }
    }

    pub fn requires_lease_lifecycle_control(self) -> bool {
        matches!(self, Self::LeasePause | Self::LeaseExpired)
    }

    fn receive_timeout(self) -> Duration {
        match self {
            Self::LeaseExpired => LEASE_EXPIRED_NEGATIVE_CONTROL_TIMEOUT,
            _ => NEGATIVE_CONTROL_TIMEOUT,
        }
    }

    fn station_control(self) -> Option<CapabilityNegativeControl> {
        match self {
            Self::Unauthorized => Some(CapabilityNegativeControl::Unauthorized),
            Self::SignatureTamper => Some(CapabilityNegativeControl::SignatureTamper),
            Self::CrossDevice => Some(CapabilityNegativeControl::CrossDevice),
            Self::Unsupported
            | Self::SchemaMismatch
            | Self::LeasePause
            | Self::LeaseExpired
            | Self::PermissionDenied
            | Self::PermissionGranted => None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityExecutionCounters {
    pub local_execution_attempt_count: u64,
    pub local_side_effect_count: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityLeaseTransitionFacts {
    pub source_capability_session_id_hash: String,
    pub source_lease_id_hash: String,
    pub source_lease_revision: u64,
    pub source_expires_at_ms: i64,
    pub current_capability_session_id_hash: String,
    pub current_lease_id_hash: String,
    pub current_expires_at_ms: i64,
    pub current_lease_revision: u64,
    pub current_pull_cursor: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityNegativeControlFacts {
    pub control: &'static str,
    pub availability: &'static str,
    pub unavailable_reason: Option<&'static str>,
    pub capability_session_id_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worker_paused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_expires_at_ms: Option<i64>,
    pub before: CapabilityExecutionCounters,
    pub station: Option<CapabilityNegativeControlStationFact>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_station: Option<CapabilityNegativeControlStationFact>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay_station: Option<CapabilityNegativeControlStationFact>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lease_transition: Option<CapabilityLeaseTransitionFacts>,
    pub after: CapabilityExecutionCounters,
}

struct CapabilityNegativeControlRequest {
    control: RequestedCapabilityNegativeControl,
    capability_session_id_hash: String,
    cross_device_session_id: Option<String>,
    capability_id: Option<String>,
    permission_kind: Option<String>,
    response: mpsc::SyncSender<Result<CapabilityNegativeControlFacts, String>>,
}

/// One user-initiated workspace activation. `None` restores the private
/// sandbox root; `Some` authorizes a project directory for the session.
struct WorkspaceActivationRequest {
    actor_ptid: String,
    device_id: String,
    /// Canonical project root, or None to fall back to the sandbox root.
    root: Option<PathBuf>,
    response: mpsc::SyncSender<Result<Option<PathBuf>, String>>,
}

fn workspace_scope_key(actor_ptid: &str, device_id: &str) -> String {
    format!("{actor_ptid}\x00{device_id}")
}

impl CapabilityWorkerSupervisor {
    pub fn new(state: Arc<AppState>) -> Self {
        Self {
            state,
            surface: ClientSurface::from_environment(),
            app: Mutex::new(None),
            stopping: Arc::new(AtomicBool::new(false)),
            thread: Mutex::new(None),
            snapshot: Arc::new(Mutex::new(Vec::new())),
            negative_controls: Arc::new(Mutex::new(VecDeque::new())),
            desired_roots: Arc::new(Mutex::new(HashMap::new())),
            shell_modes: Arc::new(Mutex::new(HashMap::new())),
            workspace_requests: Arc::new(Mutex::new(VecDeque::new())),
            acceptance_hooks: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Activate a user-selected project directory for the actor/device
    /// capability session, or restore the private sandbox root when `root`
    /// is None. Applies to a live worker immediately and is remembered for
    /// the next registration when the worker is not up yet.
    pub fn activate_workspace(
        &self,
        actor_ptid: &str,
        device_id: &str,
        root: Option<PathBuf>,
    ) -> Result<Option<PathBuf>, String> {
        let root = match root {
            Some(path) => Some(workspace_choices::validate_directory(
                &path.to_string_lossy(),
            )?),
            None => None,
        };
        let key = workspace_scope_key(actor_ptid, device_id);
        workspace_choices::save_active_root(actor_ptid, device_id, root.as_deref())?;
        {
            let mut roots = self
                .desired_roots
                .lock()
                .map_err(|_| "workspace roots lock poisoned".to_string())?;
            match &root {
                Some(path) => {
                    roots.insert(key.clone(), path.clone());
                }
                None => {
                    roots.remove(&key);
                }
            }
        }
        if self
            .thread
            .lock()
            .map_err(|_| "supervisor lock poisoned".to_string())?
            .is_none()
        {
            // Engine not running yet; the desired root is applied when the
            // worker registers. Report the effective root that will be used.
            return Ok(root);
        }
        let (tx, rx) = mpsc::sync_channel(1);
        self.workspace_requests
            .lock()
            .map_err(|_| "workspace request lock poisoned".to_string())?
            .push_back(WorkspaceActivationRequest {
                actor_ptid: actor_ptid.to_string(),
                device_id: device_id.to_string(),
                root: root.clone(),
                response: tx,
            });
        rx.recv_timeout(Duration::from_secs(10))
            .map_err(|_| "workspace activation timed out".to_string())?
    }

    /// Current project root selected for an actor/device, if any.
    pub fn active_workspace(
        &self,
        actor_ptid: &str,
        device_id: &str,
    ) -> Result<Option<PathBuf>, String> {
        let selected = self
            .desired_roots
            .lock()
            .map_err(|_| "workspace roots lock poisoned".to_string())?
            .get(&workspace_scope_key(actor_ptid, device_id))
            .cloned();
        match selected {
            Some(root) => Ok(Some(root)),
            None => workspace_choices::load_active_root(actor_ptid, device_id),
        }
    }

    /// Sets the machine-local shell authorization for the actor's session.
    /// Full Access lets arbitrary commands run (cwd still pinned inside the
    /// granted workspace); Standard keeps the hard command allowlist. The
    /// shared atomic applies to a live worker immediately.
    pub fn set_shell_access(
        &self,
        actor_ptid: &str,
        device_id: &str,
        full_access: bool,
    ) -> Result<(), String> {
        let key = workspace_scope_key(actor_ptid, device_id);
        let handle = {
            let mut modes = self
                .shell_modes
                .lock()
                .map_err(|_| "shell mode lock poisoned".to_string())?;
            modes
                .entry(key)
                .or_insert_with(|| Arc::new(AtomicU8::new(0)))
                .clone()
        };
        handle.store(if full_access { 1 } else { 0 }, Ordering::SeqCst);
        Ok(())
    }

    pub fn shell_access_full(&self, actor_ptid: &str, device_id: &str) -> Result<bool, String> {
        Ok(self
            .shell_modes
            .lock()
            .map_err(|_| "shell mode lock poisoned".to_string())?
            .get(&workspace_scope_key(actor_ptid, device_id))
            .is_some_and(|handle| handle.load(Ordering::SeqCst) == 1))
    }

    /// Resolves the device id the worker for an actor registers under, taken
    /// from the actor-device messaging engine the authenticated session
    /// activated.
    pub fn device_id_for_actor(&self, actor_ptid: &str) -> Result<String, String> {
        let session = self
            .state
            .sessions
            .snapshot_all()
            .into_iter()
            .find(|session| session.actor.ptid == actor_ptid)
            .ok_or_else(|| "authenticated actor session is unavailable".to_string())?;
        let engine = self
            .state
            .messaging_engines
            .get(&session.account_id)?
            .ok_or_else(|| "actor device engine is unavailable".to_string())?;
        Ok(engine.endpoint().device_id.clone())
    }

    pub fn list_workspace_choices(
        &self,
        actor_ptid: &str,
    ) -> Result<Vec<workspace_choices::WorkspaceChoice>, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        Ok(workspace_choices::list_choices(actor_ptid, &device_id))
    }

    /// Persists a user-picked directory as a reusable project choice. The
    /// folder dialog runs in the UI surface; this validates and stores the
    /// returned path, and is also the headless entry that accepts a path
    /// directly.
    pub fn add_workspace_choice(
        &self,
        actor_ptid: &str,
        raw_path: &str,
    ) -> Result<workspace_choices::WorkspaceChoice, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        let root = workspace_choices::validate_directory(raw_path)?;
        workspace_choices::add_choice(actor_ptid, &device_id, &root, None)
    }

    /// Creates a user-initiated git worktree under
    /// `<base>/.peers-worktrees/<name>` and persists it as a choice.
    pub fn create_workspace_choice(
        &self,
        actor_ptid: &str,
        base_path: &str,
        name: &str,
    ) -> Result<workspace_choices::WorkspaceChoice, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        let base = workspace_choices::validate_directory(base_path)?;
        let worktree = workspace_choices::create_worktree(&base, name)?;
        workspace_choices::add_choice(actor_ptid, &device_id, &worktree, Some(&base))
    }

    pub fn remove_workspace_choice(&self, actor_ptid: &str, locator: &str) -> Result<(), String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        workspace_choices::remove_choice(actor_ptid, &device_id, locator)
    }

    /// Persists the permission mode for the actor's active workspace choice.
    pub fn set_workspace_permission_mode(
        &self,
        actor_ptid: &str,
        mode: &str,
    ) -> Result<workspace_choices::WorkspaceChoice, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        workspace_choices::set_active_permission_mode(actor_ptid, &device_id, mode)
    }

    /// Reads the persisted permission mode for the actor's active choice.
    /// Returns an empty string for the legacy/unset posture.
    pub fn active_workspace_permission_mode(&self, actor_ptid: &str) -> Result<String, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        workspace_choices::active_permission_mode(actor_ptid, &device_id)
    }

    /// Activates a stored project locator for the live capability session,
    /// or restores the private sandbox when the locator is absent.
    pub fn activate_workspace_choice(
        &self,
        actor_ptid: &str,
        locator: Option<&str>,
    ) -> Result<Option<PathBuf>, String> {
        let device_id = self.device_id_for_actor(actor_ptid)?;
        let root = match locator.map(str::trim).filter(|value| !value.is_empty()) {
            Some(raw) => Some(workspace_choices::validate_directory(raw)?),
            None => None,
        };
        self.activate_workspace(actor_ptid, &device_id, root)
    }

    /// Binds the Tauri handle before start. Device browser tools require the
    /// handle to drive the managed browser worker from the supervisor thread.
    pub fn attach_app(&self, app: tauri::AppHandle) -> Result<(), String> {
        crate::application::computer_use::configure(&app)?;
        *self
            .app
            .lock()
            .map_err(|_| "client capability supervisor app lock poisoned".to_string())? = Some(app);
        Ok(())
    }

    pub fn start(&self) -> Result<(), String> {
        let mut handle = self
            .thread
            .lock()
            .map_err(|_| "client capability supervisor lock poisoned".to_string())?;
        if handle.is_some() {
            return Ok(());
        }
        self.stopping.store(false, Ordering::SeqCst);
        let state = self.state.clone();
        let app = self
            .app
            .lock()
            .map_err(|_| "client capability supervisor app lock poisoned".to_string())?
            .clone();
        let stopping = self.stopping.clone();
        let snapshot = self.snapshot.clone();
        let negative_controls = self.negative_controls.clone();
        let desired_roots = self.desired_roots.clone();
        let shell_modes = self.shell_modes.clone();
        let workspace_requests = self.workspace_requests.clone();
        let acceptance_hooks = self.acceptance_hooks.clone();
        let surface = self.surface;
        *handle = Some(
            thread::Builder::new()
                .name("client-capability-supervisor".to_string())
                .spawn(move || {
                    run_supervisor(
                        state,
                        surface,
                        app,
                        stopping,
                        snapshot,
                        negative_controls,
                        desired_roots,
                        shell_modes,
                        workspace_requests,
                        acceptance_hooks,
                    )
                })
                .map_err(|error| format!("start client capability supervisor: {error}"))?,
        );
        Ok(())
    }

    pub fn starts_automatically(&self) -> bool {
        self.surface.starts_automatically()
    }

    pub fn shutdown(&self) -> Result<(), String> {
        self.stopping.store(true, Ordering::SeqCst);
        let handle = self
            .thread
            .lock()
            .map_err(|_| "client capability supervisor lock poisoned".to_string())?
            .take();
        if let Some(handle) = handle {
            handle
                .join()
                .map_err(|_| "client capability supervisor thread panicked".to_string())?;
        }
        Ok(())
    }

    pub fn snapshot(&self) -> Result<Vec<CapabilityWorkerSnapshot>, String> {
        self.snapshot
            .lock()
            .map(|snapshot| snapshot.clone())
            .map_err(|_| "client capability supervisor snapshot lock poisoned".to_string())
    }

    #[cfg(feature = "acceptance-webdriver")]
    pub fn arm_acceptance_hook(
        &self,
        actor_ptid: &str,
        scenario_handle: &str,
        barrier: &str,
        family: i32,
    ) -> Result<(), String> {
        let family = CapabilityAcceptanceScenarioFamily::try_from(family)
            .map_err(|_| "CAPABILITY_ACCEPTANCE_EXECUTOR_HOOK_FAMILY_INVALID".to_string())?;
        if !actor_ptid.starts_with("ptid:")
            || scenario_handle.trim().is_empty()
            || barrier.trim().is_empty()
            || !matches!(
                family,
                CapabilityAcceptanceScenarioFamily::GovernedToolJ03
                    | CapabilityAcceptanceScenarioFamily::McpJ04
            )
        {
            return Err("CAPABILITY_ACCEPTANCE_EXECUTOR_HOOK_INVALID".to_string());
        }
        let mut hooks = self
            .acceptance_hooks
            .lock()
            .map_err(|_| "capability acceptance hook registry lock poisoned".to_string())?;
        if hooks.contains_key(actor_ptid) {
            return Err("CAPABILITY_ACCEPTANCE_EXECUTOR_HOOK_ALREADY_ARMED".to_string());
        }
        hooks.insert(
            actor_ptid.to_string(),
            ExecutorAcceptanceHook {
                scenario_handle: scenario_handle.to_string(),
                barrier: barrier.to_string(),
                family,
            },
        );
        Ok(())
    }

    #[cfg(feature = "acceptance-webdriver")]
    pub fn clear_acceptance_hook(
        &self,
        actor_ptid: &str,
        scenario_handle: &str,
    ) -> Result<(), String> {
        let mut hooks = self
            .acceptance_hooks
            .lock()
            .map_err(|_| "capability acceptance hook registry lock poisoned".to_string())?;
        if hooks
            .get(actor_ptid)
            .is_some_and(|hook| hook.scenario_handle == scenario_handle)
        {
            hooks.remove(actor_ptid);
        }
        Ok(())
    }

    fn context_for_actor(&self, actor_ptid: &str) -> Result<WorkerContext, String> {
        let session = self
            .state
            .sessions
            .snapshot_all()
            .into_iter()
            .find(|session| session.actor.ptid == actor_ptid)
            .ok_or_else(|| "authenticated actor session is unavailable".to_string())?;
        let app = self
            .app
            .lock()
            .map_err(|_| "client capability supervisor app lock poisoned".to_string())?
            .clone();
        worker_context(self.state.station.client(), &self.state, session, app)
    }

    pub fn emit_negative_control(
        &self,
        control: RequestedCapabilityNegativeControl,
        capability_session_id_hash: String,
        cross_device_session_id: Option<String>,
        capability_id: Option<String>,
        permission_kind: Option<String>,
    ) -> Result<CapabilityNegativeControlFacts, String> {
        if capability_session_id_hash.trim().is_empty() {
            return Err("AS_F10_CAPABILITY_SESSION_HASH_REQUIRED".to_string());
        }
        let (response, receiver) = mpsc::sync_channel(1);
        self.negative_controls
            .lock()
            .map_err(|_| "client capability negative-control queue lock poisoned".to_string())?
            .push_back(CapabilityNegativeControlRequest {
                control,
                capability_session_id_hash,
                cross_device_session_id,
                capability_id,
                permission_kind,
                response,
            });
        receiver
            .recv_timeout(control.receive_timeout())
            .map_err(|_| "AS_F10_NEGATIVE_CONTROL_TIMEOUT".to_string())?
    }
}

#[derive(Clone)]
struct WorkerContext {
    station_client: StationClient,
    station_scope: StationRequestScope,
    account_id: String,
    actor_ptid: String,
    device_id: String,
    token: String,
    signing_key_id: String,
    signing_key: ed25519_dalek::SigningKey,
    app: Option<tauri::AppHandle>,
}

impl WorkerContext {
    fn transport(&self) -> Result<CapabilityStationTransport<'_>, String> {
        CapabilityStationTransport::new(
            &self.station_client,
            &self.actor_ptid,
            &self.device_id,
            &self.token,
            &self.signing_key_id,
            &self.signing_key,
        )
    }
}

struct ActiveWorker {
    context: WorkerContext,
    lease: ClientCapabilityLease,
    ledger: Option<ReceiptLedger>,
    resources: Option<ResourceRegistry>,
    executor: Option<Arc<LocalCapabilityExecutor>>,
    workspace_root: Option<workspace_grants::WorkspaceRoot>,
    pull_cursor: u64,
    surface: ClientSurface,
    paused: bool,
    connector_projection_epoch: u64,
    mcp_projection_epoch: u64,
    plugin_projection_epoch: u64,
    execution: Option<WorkerExecution>,
    native_executions: HashMap<String, super::native_execution::NativeExecution>,
    lease_gate: Arc<Mutex<()>>,
    live_revision: Arc<AtomicU64>,
    live_revoked: Arc<AtomicBool>,
    live_expiry: Arc<AtomicI64>,
    computer_reconcile_at: Instant,
}

struct WorkerExecution {
    envelope: ClientCapabilityRequest,
    last_sequence: u64,
    control: Arc<client_capability_core::control::ExecutionControl>,
    thread: JoinHandle<Result<ConsumeOutcome, String>>,
}

/// Receipt-only view of the desktop station transport for the shared
/// reporter. The transport's trait `submit` additionally uploads artifacts;
/// the retirement gate must cover receipt revalidation/signing and the receipt
/// POST only, so artifact bytes are uploaded by [`DesktopCapabilityReporter`]
/// after the shared reporter releases the gate.
struct ReceiptSubmissionTransport<'a>(&'a CapabilityStationTransport<'a>);

impl ReceiptReporter for ReceiptSubmissionTransport<'_> {
    fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
        self.0.submit_receipt(receipt)
    }
}

/// Desktop submission boundary composed around the shared crate reporter.
///
/// The crate [`client_capability_core::receipt_reporter::LiveReceiptReporter`]
/// owns the original lease gate, retirement revalidation and recovery signing
/// through receipt transport submission (the shared invariant boundary). This
/// adapter adds the Agent-hook control projection that must run after the
/// PREPARED acknowledgement and before the durable effect latch, and performs
/// bulk artifact upload only after the terminal gate is released so a slow
/// upload cannot block lease renewal or supervisor polling.
struct DesktopCapabilityReporter<'a> {
    shared: client_capability_core::receipt_reporter::LiveReceiptReporter<'a>,
    transport: &'a CapabilityStationTransport<'a>,
    context: &'a WorkerContext,
    envelope: &'a ClientCapabilityRequest,
    control: &'a Arc<client_capability_core::control::ExecutionControl>,
}

impl ReceiptReporter for DesktopCapabilityReporter<'_> {
    fn submit(&self, receipt: &ClientCapabilityReceipt) -> Result<(), String> {
        if receipt.status == ClientCapabilityReceiptStatus::Prepared as i32
            && self.envelope.hook_input.is_some()
        {
            // The shared reporter forwards the PREPARED receipt through the
            // receipt-only transport; then project the original signed control
            // after PREPARED and before the original durable effect latch.
            self.shared.submit(receipt)?;
            let state = execution_state(self.envelope, self.control);
            let response = self.transport.pull_with_executions(
                &self.envelope.capability_session_id,
                self.envelope.dispatch_sequence,
                1,
                vec![state.clone()],
            )?;
            crate::application::terminal::background::apply_controls(
                &self.context.actor_ptid,
                &response.process_controls,
            )?;
            if response.execution_controls.len() != 1 {
                return Err("CLIENT_CAPABILITY_HOOK_CONTROL_MISSING".into());
            }
            // The execution thread already holds the original preparation
            // gate; the hook projection must not relock it.
            apply_execution_controls(&state, self.control, None, response.execution_controls)?;
            return Ok(());
        }
        self.shared.submit(receipt)?;
        // The shared reporter drops the retirement gate once the receipt
        // submission returns. Accepted originals can transfer while the lease
        // renews; upload errors keep the receipt in its recovery outbox.
        self.transport.upload_artifacts(receipt)
    }
}

impl WorkerExecution {
    fn state(&self) -> ClientCapabilityExecutionState {
        execution_state(&self.envelope, &self.control)
    }
}

impl Drop for ActiveWorker {
    fn drop(&mut self) {
        {
            let _admission = self
                .lease_gate
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            self.live_revoked.store(true, Ordering::Release);
            if let Some(execution) = self.execution.as_ref() {
                execution.control.cancelled.store(true, Ordering::Release);
            }
        }
        if let Some(execution) = self.execution.take() {
            if execution.thread.join().is_err() {
                tracing::error!("owned capability execution panicked during shutdown");
            }
        }
        self.native_executions.clear();
        crate::application::terminal::background::shutdown(
            &self.context.actor_ptid,
            &self.lease.capability_session_id,
        );
    }
}

impl ActiveWorker {
    fn register(
        context: WorkerContext,
        surface: ClientSurface,
        desired_root: Option<PathBuf>,
        shell_handle: Arc<AtomicU8>,
    ) -> Result<Self, String> {
        let connector_projection_epoch = oauth2::connector_projection_epoch();
        let mcp_projection_epoch = crate::application::mcp::mcp_projection_epoch();
        let plugin_projection_epoch =
            crate::application::extensibility::cutover::projection_epoch();
        let contracts = local_contracts(surface, &context.actor_ptid)?;
        let (executor, ledger, resources) = if !contracts.is_empty() {
            let resources =
                super::storage::open_resource_registry(&context.actor_ptid, &context.device_id)?;
            let browser_bridge = context.app.clone().map(|app| {
                Arc::new(crate::application::browser::AgentBrowserBridge::new(
                    app,
                    context.station_client.clone(),
                    context.token.clone(),
                    context.device_id.clone(),
                    resources.clone(),
                ))
            });
            let executor = LocalCapabilityExecutor::new(
                &context.actor_ptid,
                contracts.clone(),
                browser_bridge,
                shell_handle,
            )?
            .with_computer_use(
                if contracts
                    .iter()
                    .any(|contract| contract.capability_id.starts_with("computer."))
                {
                    Some(crate::application::computer_use::ComputerUseBridge::new(
                        &context.actor_ptid,
                        &context.device_id,
                        context.app.clone(),
                    )?)
                } else {
                    None
                },
            );
            let ledger =
                super::storage::open_receipt_ledger(&context.actor_ptid, &context.device_id)?;
            recover_persisted_receipts(&context, &ledger, &resources, &executor)?;
            (Some(Arc::new(executor)), Some(ledger), Some(resources))
        } else {
            (None, None, None)
        };
        let transport = CapabilityStationTransport::new(
            &context.station_client,
            &context.actor_ptid,
            &context.device_id,
            &context.token,
            &context.signing_key_id,
            &context.signing_key,
        )?;
        let lease = transport.register(advertisement(&context, &contracts, surface))?;
        ensure_lease_identity(&context, &lease)?;
        let workspace_root = match resources.as_ref() {
            Some(registry) => {
                let root = workspace_root_for_registration(
                    &context.actor_ptid,
                    &context.device_id,
                    desired_root,
                )?;
                let root = workspace_grants::WorkspaceRoot::open(&root)?;
                let grants = workspace_grants::build_workspace_grants(&lease, &root)?;
                workspace_grants::register_workspace_grants(
                    registry,
                    &lease.capability_session_id,
                    &grants,
                )?;
                if !grants.is_empty() {
                    let references = grants
                        .iter()
                        .map(|grant| grant.reference.clone())
                        .collect::<Vec<_>>();
                    transport.declare_resource_grants(&lease.capability_session_id, &references)?;
                }
                Some(root)
            }
            None => None,
        };
        Ok(Self {
            live_revision: Arc::new(AtomicU64::new(lease.lease_revision)),
            live_revoked: Arc::new(AtomicBool::new(false)),
            live_expiry: Arc::new(AtomicI64::new(lease_expiry_ms(&lease)?)),
            lease_gate: Arc::new(Mutex::new(())),
            execution: None,
            native_executions: HashMap::new(),
            ledger,
            resources,
            context,
            lease,
            executor,
            workspace_root,
            pull_cursor: 0,
            surface,
            paused: false,
            connector_projection_epoch,
            mcp_projection_epoch,
            plugin_projection_epoch,
            computer_reconcile_at: Instant::now(),
        })
    }

    /// Re-registers and re-declares workspace grants against the renewed
    /// lease so the opaque roots remain valid while the worker stays online.
    fn refresh_workspace_grants(&mut self) -> Result<(), String> {
        let (Some(root), Some(registry)) = (&self.workspace_root, &self.resources) else {
            return Ok(());
        };
        let grants = workspace_grants::build_workspace_grants(&self.lease, root)?;
        if grants.is_empty() {
            return Ok(());
        }
        workspace_grants::register_workspace_grants(
            registry,
            &self.lease.capability_session_id,
            &grants,
        )?;
        let references = grants
            .iter()
            .map(|grant| grant.reference.clone())
            .collect::<Vec<_>>();
        self.transport()?
            .declare_resource_grants(&self.lease.capability_session_id, &references)?;
        Ok(())
    }

    /// Applies a freshly activated workspace root and atomically replaces the
    /// declared grants. `None` restores the private provisioned sandbox. A
    /// project root that has vanished since activation fails before the
    /// current grants are touched, so a failed activation never downgrades
    /// or widens the live authorization mid-session.
    fn redeclare_workspace(&mut self, root: Option<PathBuf>) -> Result<PathBuf, String> {
        let next = match root {
            Some(path) => {
                if !path.is_dir() {
                    return Err(format!(
                        "workspace directory is unavailable: {}",
                        path.display()
                    ));
                }
                path
            }
            None => workspace_grants::provision_actor_workspace(
                &self.context.actor_ptid,
                &self.context.device_id,
            )?,
        };
        let next_root = workspace_grants::WorkspaceRoot::open(&next)?;
        let previous = self.workspace_root.replace(next_root);
        if let Err(error) = self.refresh_workspace_grants() {
            self.workspace_root = previous;
            return Err(error);
        }
        Ok(next)
    }

    fn same_identity(&self, candidate: &WorkerContext) -> bool {
        self.context.account_id == candidate.account_id
            && self.context.station_scope == candidate.station_scope
            && self.context.actor_ptid == candidate.actor_ptid
            && self.context.device_id == candidate.device_id
            && self.context.signing_key_id == candidate.signing_key_id
            && token_digest(&self.context.token) == token_digest(&candidate.token)
    }

    fn reconcile_computer_resources(&mut self) {
        // Native resources must also close when the chat WebView disconnects.
        // The existing supervisor rereads Station truth; no task state or
        // independent polling service is introduced.
        if self.execution.is_some() || Instant::now() < self.computer_reconcile_at {
            return;
        }
        self.computer_reconcile_at = Instant::now() + Duration::from_secs(5);
        let Some(bridge) = self
            .executor
            .as_ref()
            .and_then(|executor| executor.computer_use())
        else {
            return;
        };
        let Ok(snapshots) = bridge.snapshots() else {
            return;
        };
        let deadline = Instant::now() + Duration::from_secs(1);
        let check = || {
            if self.live_revoked.load(Ordering::Acquire) || Instant::now() >= deadline {
                Err("COMPUTER_RESOURCE_RECONCILIATION_CANCELLED".into())
            } else {
                Ok(())
            }
        };
        for snapshot in snapshots {
            use crate::model::agent::{GetTurnTraceRequest, GetTurnTraceResponse, TurnStatus};
            let read: Result<GetTurnTraceResponse, _> =
                self.context.station_client.request_bounded_proto_read(
                    &self.context.station_scope,
                    "/sub-agent/agent/turn/trace/get",
                    &self.context.token,
                    &GetTurnTraceRequest {
                        turn_id: snapshot.turn_id.clone(),
                        trace_id: String::new(),
                    },
                    deadline,
                    &check,
                );
            let Ok(response) = read else {
                break;
            };
            let Some(turn) = response.entry.and_then(|entry| entry.turn) else {
                continue;
            };
            if turn.turn_id == snapshot.turn_id
                && turn.conversation_id == snapshot.conversation_id
                && matches!(
                    TurnStatus::try_from(turn.status),
                    Ok(TurnStatus::Completed
                        | TurnStatus::Failed
                        | TurnStatus::Interrupted
                        | TurnStatus::Cancelled)
                )
            {
                bridge.end_turn(&turn.turn_id);
            }
        }
    }

    fn tick(
        &mut self,
        acceptance_hooks: &Mutex<HashMap<String, ExecutorAcceptanceHook>>,
    ) -> Result<(), String> {
        let now_ms = now_unix_ms();
        match lease_tick_decision(self.paused, lease_expiry_ms(&self.lease)?, now_ms) {
            LeaseTickDecision::Paused => return Ok(()),
            LeaseTickDecision::Expired => return Err("CLIENT_CAPABILITY_LEASE_EXPIRED".to_string()),
            LeaseTickDecision::Renew => self.renew()?,
            LeaseTickDecision::Pull => {}
        }
        self.reconcile_computer_resources();
        if self
            .execution
            .as_ref()
            .is_some_and(|execution| execution.thread.is_finished())
        {
            let execution = self.execution.take().expect("observed owned execution");
            let mut state = execution.state();
            let outcome = execution
                .thread
                .join()
                .map_err(|_| "CLIENT_CAPABILITY_EXECUTION_THREAD_PANICKED".to_string())?;
            outcome?;
            if execution.envelope.hook_input.is_some() {
                state.execution_joined = true;
                let response = self.transport()?.pull_with_executions(
                    &self.lease.capability_session_id,
                    self.pull_cursor,
                    1,
                    vec![state.clone()],
                )?;
                if response.execution_controls.len() != 1
                    || !response.execution_controls[0]
                        .execution
                        .as_ref()
                        .is_some_and(|confirmed| {
                            confirmed.execution_joined && same_execution_state(confirmed, &state)
                        })
                {
                    return Err("CLIENT_CAPABILITY_HOOK_JOIN_UNCONFIRMED".into());
                }
                crate::application::terminal::background::apply_controls(
                    &self.context.actor_ptid,
                    &response.process_controls,
                )?;
            }
            self.pull_cursor = advance_pull_cursor(
                self.pull_cursor,
                execution.envelope.dispatch_sequence,
                execution.last_sequence,
            )?;
        }
        if self.executor.is_none() {
            return Ok(());
        }

        let response = self.transport()?.pull_with_native_pipes(
            &self.lease.capability_session_id,
            self.pull_cursor,
            1,
            self.execution
                .as_ref()
                .map(|execution| vec![execution.state()])
                .unwrap_or_default(),
            self.native_executions
                .values()
                .map(|execution| execution.observation())
                .collect(),
        )?;
        self.apply_native_pipes(response.native_runtime_pipes)?;
        crate::application::terminal::background::apply_controls(
            &self.context.actor_ptid,
            &response.process_controls,
        )?;
        if let Some(execution) = self.execution.as_ref() {
            apply_execution_controls(
                &execution.state(),
                &execution.control,
                Some(&self.lease_gate),
                response.execution_controls,
            )?;
            return Ok(());
        }
        let response_last_sequence = response.last_sequence;
        let had_requests = !response.requests.is_empty();
        if response.requests.len() > 1 {
            return Err("CLIENT_CAPABILITY_PULL_LIMIT_EXCEEDED".to_string());
        }
        if let Some(envelope) = response.requests.into_iter().next() {
            if envelope.dispatch_sequence <= self.pull_cursor {
                return Err("CLIENT_CAPABILITY_PULL_SEQUENCE_REGRESSION".to_string());
            }
            advance_pull_cursor(
                self.pull_cursor,
                envelope.dispatch_sequence,
                response_last_sequence,
            )?;
            let execution_lease = execution_lease(&self.context, &self.lease)?;
            let hook = acceptance_hooks
                .lock()
                .map_err(|_| "capability acceptance hook registry lock poisoned".to_string())?
                .get(&self.context.actor_ptid)
                .cloned();
            let context = self.context.clone();
            let ledger = self
                .ledger
                .clone()
                .ok_or("CLIENT_CAPABILITY_LEDGER_UNAVAILABLE")?;
            let resources = self
                .resources
                .clone()
                .ok_or("CLIENT_CAPABILITY_RESOURCE_REGISTRY_UNAVAILABLE")?;
            let executor = self
                .executor
                .clone()
                .ok_or("CLIENT_CAPABILITY_EXECUTOR_UNAVAILABLE")?;
            let gate = self.lease_gate.clone();
            let revision = self.live_revision.clone();
            let revoked = self.live_revoked.clone();
            let expiry = self.live_expiry.clone();
            let control = Arc::new(client_capability_core::control::ExecutionControl::default());
            let running_control = control.clone();
            let running_envelope = envelope.clone();
            let thread = thread::Builder::new()
                .name("capability-execution".into())
                .spawn(move || {
                    let mut preparation =
                        Some(gate.lock().map_err(|_| "capability lease gate poisoned")?);
                    let transport = context.transport()?;
                    let recovery_candidate = FencedExecutor::new(
                        &execution_lease,
                        &ledger,
                        &resources,
                        &context.signing_key_id,
                        &context.signing_key,
                        executor.as_ref(),
                        &transport,
                    );
                    let recovery_lease =
                        recovery_candidate.terminal_receipt_recovery_lease(&running_envelope)?;
                    if recovery_lease.is_none()
                        && (revision.load(Ordering::Acquire)
                            != running_envelope.capability_lease_revision
                            || revoked.load(Ordering::Acquire))
                    {
                        return Err("CLIENT_CAPABILITY_AUTHORITY_MISMATCH".to_string());
                    }
                    let reporter_envelope = running_envelope.clone();
                    // The crate reporter owns the lease gate, retirement
                    // revalidation and recovery signing. Its transport must be
                    // receipt-only: the raw CapabilityStationTransport's
                    // ReceiptReporter also uploads artifacts, while the desktop
                    // adapter owns the single post-gate artifact upload.
                    let receipt_transport = ReceiptSubmissionTransport(&transport);
                    // The desktop adapter adds the Agent-hook control projection
                    // and the artifact upload boundary from the Lark line.
                    let shared_reporter = LiveReceiptReporter {
                        transport: &receipt_transport,
                        envelope: &reporter_envelope,
                        signing_key_id: &context.signing_key_id,
                        signing_key: &context.signing_key,
                        gate: &gate,
                        revision: &revision,
                        revoked: &revoked,
                    };
                    let reporter = DesktopCapabilityReporter {
                        shared: shared_reporter,
                        transport: &transport,
                        context: &context,
                        envelope: &reporter_envelope,
                        control: &running_control,
                    };
                    let fenced = FencedExecutor::new(
                        recovery_lease.as_ref().unwrap_or(&execution_lease),
                        &ledger,
                        &resources,
                        &context.signing_key_id,
                        &context.signing_key,
                        executor.as_ref(),
                        &reporter,
                    )
                    .with_live_execution(running_control.clone(), &revision, &revoked)
                    .with_live_admission(&gate, &expiry);
                    fenced
                        .consume_with_scenario_hook(running_envelope, &mut |barrier, _| {
                            if barrier == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT
                                || barrier == ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT
                            {
                                preparation.take();
                            }
                            let Some(hook) = hook.as_ref() else {
                                return Ok(false);
                            };
                            if !executor_acceptance_hook_matches(
                                hook.family,
                                &hook.barrier,
                                barrier,
                            ) {
                                return Ok(false);
                            }
                            let response = transport.reach_acceptance_scenario_barrier(
                                &hook.scenario_handle,
                                &hook.barrier,
                            )?;
                            if response.scenario_handle != hook.scenario_handle
                                || response.barrier != hook.barrier
                            {
                                return Err(
                                    "CAPABILITY_ACCEPTANCE_EXECUTOR_HOOK_RESPONSE_MISMATCH"
                                        .to_string(),
                                );
                            }
                            Ok(response.interrupted)
                        })
                        .map_err(|error| classify_worker_execution_error(error, hook.as_ref()))
                })
                .map_err(|error| format!("spawn owned capability execution: {error}"))?;
            self.execution = Some(WorkerExecution {
                envelope,
                last_sequence: response_last_sequence,
                control,
                thread,
            });
            return Ok(());
        }
        self.pull_cursor =
            finalize_pull_cursor(self.pull_cursor, response_last_sequence, had_requests)?;
        Ok(())
    }

    fn renew(&mut self) -> Result<(), String> {
        let gate = self.lease_gate.clone();
        let _preparation = gate.lock().map_err(|_| "capability lease gate poisoned")?;
        let renewed = self.transport()?.renew(&self.lease)?;
        if renewed.capability_session_id != self.lease.capability_session_id
            || renewed.lease_id != self.lease.lease_id
            || renewed.lease_revision <= self.lease.lease_revision
            || renewed.capability_set_hash != self.lease.capability_set_hash
            || renewed.device_signing_key_id != self.lease.device_signing_key_id
        {
            return Err("CLIENT_CAPABILITY_RENEW_RESPONSE_MISMATCH".to_string());
        }
        self.live_expiry
            .store(lease_expiry_ms(&renewed)?, Ordering::Release);
        self.live_revision
            .store(renewed.lease_revision, Ordering::Release);
        self.lease = renewed;
        self.refresh_workspace_grants()
    }

    fn apply_native_pipes(
        &mut self,
        frames: Vec<crate::model::agent::NativeRuntimePipeFrame>,
    ) -> Result<(), String> {
        use super::native_execution::{helper_path, NativeExecution, MAX_PIPES};
        let mut seen = HashSet::new();
        // One response may retire eight old pipes while announcing eight new
        // invocations. Retired stop frames do not occupy the execution limit.
        if frames.len() > MAX_PIPES * 2 {
            return Err("NATIVE_DEVICE_PIPE_LIMIT_EXCEEDED".into());
        }
        let mut retiring = 0;
        let mut starting = 0;
        for frame in &frames {
            if frame.pipe_id.is_empty() || !seen.insert(frame.pipe_id.clone()) {
                return Err("NATIVE_DEVICE_PIPE_ID_INVALID".into());
            }
            let known = self.native_executions.contains_key(&frame.pipe_id);
            retiring += usize::from(known && frame.stop_requested);
            starting += usize::from(!known && !frame.stop_requested);
        }
        if self.native_executions.len() - retiring + starting > MAX_PIPES {
            return Err("NATIVE_DEVICE_PIPE_LIMIT_EXCEEDED".into());
        }
        for frame in frames.iter().filter(|frame| frame.stop_requested) {
            self.native_executions.remove(&frame.pipe_id);
        }
        for frame in frames.into_iter().filter(|frame| !frame.stop_requested) {
            if let Some(execution) = self.native_executions.get(&frame.pipe_id) {
                if let Err(error) = execution.apply(&frame) {
                    execution.cancel();
                    return Err(error);
                }
                continue;
            }
            if self.native_executions.len() >= MAX_PIPES {
                return Err("NATIVE_DEVICE_PIPE_LIMIT_EXCEEDED".into());
            }
            let execution = NativeExecution::start(
                frame.clone(),
                &self.lease,
                self.resources
                    .as_ref()
                    .ok_or("CLIENT_CAPABILITY_RESOURCE_REGISTRY_UNAVAILABLE")?,
                helper_path(self.context.app.as_ref())?,
                self.lease_gate.clone(),
                self.live_revoked.clone(),
                self.live_expiry.clone(),
                now_unix_ms(),
            )?;
            self.native_executions.insert(frame.pipe_id, execution);
        }
        Ok(())
    }

    fn revoke(&mut self, reason: ClientCapabilityLeaseRevokeReason) -> Result<(), String> {
        {
            let _admission = self
                .lease_gate
                .lock()
                .map_err(|_| "capability lease gate poisoned")?;
            self.live_revoked.store(true, Ordering::Release);
            if let Some(execution) = self.execution.as_ref() {
                execution.control.cancelled.store(true, Ordering::Release);
            }
        }
        self.transport()?.revoke(&self.lease, reason)?;
        Ok(())
    }

    fn replace_lease(&mut self, replacement: ClientCapabilityLease) -> Result<(), String> {
        let expiry = lease_expiry_ms(&replacement)?;
        {
            let _admission = self
                .lease_gate
                .lock()
                .map_err(|_| "capability lease gate poisoned")?;
            self.live_revoked.store(true, Ordering::Release);
            if let Some(execution) = self.execution.as_ref() {
                execution.control.cancelled.store(true, Ordering::Release);
            }
        }
        // Join outside the gate: terminal recovery submits under that gate.
        // Old dispatches must retire before the new authority becomes live.
        if let Some(execution) = self.execution.take() {
            execution
                .thread
                .join()
                .map_err(|_| "CLIENT_CAPABILITY_EXECUTION_THREAD_PANICKED".to_string())??;
        }
        self.native_executions.clear();
        let _admission = self
            .lease_gate
            .lock()
            .map_err(|_| "capability lease gate poisoned")?;
        self.live_expiry.store(expiry, Ordering::Release);
        self.live_revision
            .store(replacement.lease_revision, Ordering::Release);
        self.lease = replacement;
        self.pull_cursor = 0;
        self.live_revoked.store(false, Ordering::Release);
        Ok(())
    }

    fn transport(&self) -> Result<CapabilityStationTransport<'_>, String> {
        CapabilityStationTransport::new(
            &self.context.station_client,
            &self.context.actor_ptid,
            &self.context.device_id,
            &self.context.token,
            &self.context.signing_key_id,
            &self.context.signing_key,
        )
    }
}

fn execution_state(
    envelope: &ClientCapabilityRequest,
    control: &crate::application::tools::shell_process::ExecutionControl,
) -> ClientCapabilityExecutionState {
    ClientCapabilityExecutionState {
        request_id: envelope.request_id.clone(),
        tool_call_id: envelope.tool_call_id.clone(),
        fencing_token: envelope.fencing_token,
        dispatch_sequence: envelope.dispatch_sequence,
        payload_hash: envelope.payload_hash.clone(),
        stdout_total_bytes: control.stdout_bytes.load(Ordering::Acquire),
        stderr_total_bytes: control.stderr_bytes.load(Ordering::Acquire),
        execution_joined: false,
    }
}

fn apply_execution_controls(
    expected: &ClientCapabilityExecutionState,
    control: &crate::application::tools::shell_process::ExecutionControl,
    gate: Option<&Mutex<()>>,
    controls: Vec<crate::model::agent::ClientCapabilityExecutionControl>,
) -> Result<(), String> {
    for instruction in controls {
        let state = instruction
            .execution
            .ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_INVALID")?;
        if !same_execution_state(&state, expected) {
            return Err("CLIENT_CAPABILITY_EXECUTION_CONTROL_SCOPE_MISMATCH".into());
        }
        if instruction.stop_requested {
            let _admission = gate
                .map(|gate| gate.lock().map_err(|_| "capability lease gate poisoned"))
                .transpose()?;
            control.cancelled.store(true, Ordering::Release);
        }
    }
    Ok(())
}

fn same_execution_state(
    left: &ClientCapabilityExecutionState,
    right: &ClientCapabilityExecutionState,
) -> bool {
    left.request_id == right.request_id
        && left.tool_call_id == right.tool_call_id
        && left.fencing_token == right.fencing_token
        && left.dispatch_sequence == right.dispatch_sequence
        && left.payload_hash == right.payload_hash
}
fn executor_acceptance_hook_matches(
    family: CapabilityAcceptanceScenarioFamily,
    configured: &str,
    reached: &str,
) -> bool {
    match family {
        CapabilityAcceptanceScenarioFamily::GovernedToolJ03
        | CapabilityAcceptanceScenarioFamily::McpJ04 => {
            configured == reached
                || (configured == ACCEPTANCE_BARRIER_REVOKE_DISPATCH_RACE
                    && reached == ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT)
                || (configured == ACCEPTANCE_BARRIER_CANCEL_BEFORE_CLEANUP
                    && reached == ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE)
                || (matches!(
                    configured,
                    ACCEPTANCE_BARRIER_BUSINESS_LEASE_TERMINAL
                        | ACCEPTANCE_BARRIER_DEADLINE_BEFORE_TERMINAL
                        | ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL
                        | ACCEPTANCE_BARRIER_STALE_FENCE_BEFORE_EVENT
                ) && reached == ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT)
        }
        _ => false,
    }
}

fn run_supervisor(
    state: Arc<AppState>,
    surface: ClientSurface,
    app: Option<tauri::AppHandle>,
    stopping: Arc<AtomicBool>,
    snapshot: Arc<Mutex<Vec<CapabilityWorkerSnapshot>>>,
    negative_controls: Arc<Mutex<VecDeque<CapabilityNegativeControlRequest>>>,
    desired_roots: Arc<Mutex<HashMap<String, PathBuf>>>,
    shell_modes: Arc<Mutex<HashMap<String, Arc<AtomicU8>>>>,
    workspace_requests: Arc<Mutex<VecDeque<WorkspaceActivationRequest>>>,
    acceptance_hooks: Arc<Mutex<HashMap<String, ExecutorAcceptanceHook>>>,
) {
    let mut workers = HashMap::<String, ActiveWorker>::new();
    let mut enrollment_backoff: HashMap<String, std::time::Instant> = HashMap::new();
    while !stopping.load(Ordering::SeqCst) {
        reconcile_workers(
            &state,
            surface,
            &app,
            &mut workers,
            &mut enrollment_backoff,
            &desired_roots,
            &shell_modes,
        );
        process_negative_controls(&negative_controls, &mut workers);
        process_workspace_requests(&workspace_requests, &mut workers);
        let mut replace_accounts = Vec::new();
        for worker in workers.values_mut() {
            if let Err(error) = worker.tick(&acceptance_hooks) {
                tracing::warn!(
                    actor = %worker.context.actor_ptid,
                    device = %worker.context.device_id,
                    error = %error,
                    "client capability worker tick failed"
                );
                if requires_worker_replacement(&error) {
                    replace_accounts.push(worker.context.account_id.clone());
                }
            }
        }
        for account in replace_accounts {
            discard_worker(
                &mut workers,
                &account,
                ClientCapabilityLeaseRevokeReason::WorkerShutdown,
            );
        }
        if let Err(error) = publish_worker_snapshot(&snapshot, &workers) {
            tracing::warn!(
                error = %error,
                "client capability worker snapshot publication failed"
            );
        }
        thread::sleep(
            if workers
                .values()
                .any(|worker| !worker.native_executions.is_empty())
            {
                Duration::from_millis(20)
            } else {
                POLL_INTERVAL
            },
        );
    }
    stop_all(
        &mut workers,
        ClientCapabilityLeaseRevokeReason::WorkerShutdown,
    );
    if let Err(error) = publish_worker_snapshot(&snapshot, &workers) {
        tracing::warn!(
            error = %error,
            "final client capability worker snapshot publication failed"
        );
    }
}

fn process_negative_controls(
    queue: &Mutex<VecDeque<CapabilityNegativeControlRequest>>,
    workers: &mut HashMap<String, ActiveWorker>,
) {
    let pending_count = queue
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .len();
    for _ in 0..pending_count {
        let request = queue
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .pop_front();
        let Some(request) = request else {
            return;
        };
        if request.control == RequestedCapabilityNegativeControl::LeaseExpired {
            match lease_expired_control_ready(workers, &request) {
                Ok(false) => {
                    queue
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .push_back(request);
                    continue;
                }
                Ok(true) => {}
                Err(error) => {
                    unpause_matching_worker(workers, &request.capability_session_id_hash);
                    let _ = request.response.send(Err(error));
                    continue;
                }
            }
        }
        let result = emit_negative_control_from_worker(workers, &request);
        let _ = request.response.send(result);
    }
}

fn process_workspace_requests(
    queue: &Mutex<VecDeque<WorkspaceActivationRequest>>,
    workers: &mut HashMap<String, ActiveWorker>,
) {
    let pending_count = queue
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .len();
    for _ in 0..pending_count {
        let request = queue
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .pop_front();
        let Some(request) = request else {
            return;
        };
        let target_key = workspace_scope_key(&request.actor_ptid, &request.device_id);
        let worker = workers.values_mut().find(|worker| {
            workspace_scope_key(&worker.context.actor_ptid, &worker.context.device_id) == target_key
        });
        match worker {
            Some(worker) => {
                let result = worker.redeclare_workspace(request.root.clone()).map(Some);
                let _ = request.response.send(result);
            }
            None => {
                // The worker is not registered yet (engine offline / lease
                // backoff). The desired root is already stored and is applied
                // atomically at registration; acknowledge with the root the
                // next registration will use.
                let _ = request.response.send(Ok(request.root.clone()));
            }
        }
    }
}

fn emit_negative_control_from_worker(
    workers: &mut HashMap<String, ActiveWorker>,
    request: &CapabilityNegativeControlRequest,
) -> Result<CapabilityNegativeControlFacts, String> {
    let account_id = matching_worker_account_id(workers, &request.capability_session_id_hash)?;
    let worker = workers
        .get_mut(&account_id)
        .ok_or_else(|| "AS_F10_CAPABILITY_SESSION_NOT_FOUND".to_string())?;
    if request.control == RequestedCapabilityNegativeControl::LeasePause {
        let before = execution_counters(worker)?;
        let source_expires_at_ms = lease_expiry_ms(&worker.lease)?;
        worker.paused = true;
        return Ok(CapabilityNegativeControlFacts {
            control: request.control.as_str(),
            availability: "available",
            unavailable_reason: None,
            capability_session_id_hash: request.capability_session_id_hash.clone(),
            worker_paused: Some(true),
            source_expires_at_ms: Some(source_expires_at_ms),
            before: before.clone(),
            station: None,
            source_station: None,
            replay_station: None,
            lease_transition: None,
            after: before,
        });
    }
    if request.control == RequestedCapabilityNegativeControl::LeaseExpired {
        return emit_lease_expired_control_from_worker(worker, request);
    }
    if matches!(
        request.control,
        RequestedCapabilityNegativeControl::PermissionDenied
            | RequestedCapabilityNegativeControl::PermissionGranted
    ) {
        return emit_permission_control_from_worker(worker, request);
    }

    let before = execution_counters(worker)?;
    let Some(station_control) = request.control.station_control() else {
        return Ok(CapabilityNegativeControlFacts {
            control: request.control.as_str(),
            availability: "unavailable",
            unavailable_reason: Some("NO_PRODUCTION_CAPABILITY_ENDPOINT"),
            capability_session_id_hash: request.capability_session_id_hash.clone(),
            worker_paused: None,
            source_expires_at_ms: None,
            before: before.clone(),
            station: None,
            source_station: None,
            replay_station: None,
            lease_transition: None,
            after: before,
        });
    };
    let station = worker.transport()?.emit_negative_control(
        station_control,
        &worker.lease.capability_session_id,
        request.cross_device_session_id.as_deref(),
    )?;
    Ok(CapabilityNegativeControlFacts {
        control: station_control.as_str(),
        availability: "available",
        unavailable_reason: None,
        capability_session_id_hash: request.capability_session_id_hash.clone(),
        worker_paused: None,
        source_expires_at_ms: None,
        before,
        station: Some(station),
        source_station: None,
        replay_station: None,
        lease_transition: None,
        after: execution_counters(worker)?,
    })
}

fn emit_permission_control_from_worker(
    worker: &mut ActiveWorker,
    request: &CapabilityNegativeControlRequest,
) -> Result<CapabilityNegativeControlFacts, String> {
    let capability_id = request
        .capability_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "GFE1_PERMISSION_CAPABILITY_ID_REQUIRED".to_string())?;
    let permission_kind = parse_permission_kind(
        request
            .permission_kind
            .as_deref()
            .ok_or_else(|| "GFE1_PERMISSION_KIND_REQUIRED".to_string())?,
    )?;
    let before = execution_counters(worker)?;
    let source_lease = worker.lease.clone();
    let mut capabilities = source_lease.capabilities.clone();
    let mut matched = false;
    for capability in &mut capabilities {
        if capability.capability_id == capability_id {
            capability.permission = match request.control {
                RequestedCapabilityNegativeControl::PermissionDenied => {
                    CapabilityPermissionState::Denied as i32
                }
                RequestedCapabilityNegativeControl::PermissionGranted => {
                    CapabilityPermissionState::Granted as i32
                }
                _ => unreachable!("permission control already matched"),
            };
            capability.permission_kind = permission_kind as i32;
            matched = true;
        }
    }
    if !matched {
        return Err("GFE1_PERMISSION_CAPABILITY_NOT_FOUND".to_string());
    }

    let replacement = worker
        .transport()?
        .register(advertisement_from_capabilities(
            &worker.context,
            capabilities,
            worker.surface,
        ))?;
    ensure_lease_identity(&worker.context, &replacement)?;
    if replacement.capability_session_id == source_lease.capability_session_id
        || replacement.lease_id == source_lease.lease_id
        || replacement.capability_set_hash == source_lease.capability_set_hash
    {
        return Err("GFE1_PERMISSION_REPLACEMENT_LEASE_MISMATCH".to_string());
    }
    worker.transport()?.revoke(
        &source_lease,
        ClientCapabilityLeaseRevokeReason::AdminPolicy,
    )?;
    worker.replace_lease(replacement)?;

    Ok(CapabilityNegativeControlFacts {
        control: request.control.as_str(),
        availability: "available",
        unavailable_reason: None,
        capability_session_id_hash: request.capability_session_id_hash.clone(),
        worker_paused: None,
        source_expires_at_ms: None,
        before,
        station: None,
        source_station: None,
        replay_station: None,
        lease_transition: Some(lease_transition_facts(
            &source_lease,
            &worker.lease,
            worker.pull_cursor,
        )?),
        after: execution_counters(worker)?,
    })
}

fn parse_permission_kind(value: &str) -> Result<CapabilityPermissionKind, String> {
    match value.trim().to_ascii_lowercase().as_str() {
        "clipboard" => Ok(CapabilityPermissionKind::Clipboard),
        "filesystem" => Ok(CapabilityPermissionKind::Filesystem),
        "camera" => Ok(CapabilityPermissionKind::Camera),
        "microphone" => Ok(CapabilityPermissionKind::Microphone),
        "notifications" => Ok(CapabilityPermissionKind::Notifications),
        "screen_capture" => Ok(CapabilityPermissionKind::ScreenCapture),
        _ => Err("GFE1_PERMISSION_KIND_INVALID".to_string()),
    }
}

fn matching_worker_account_id(
    workers: &HashMap<String, ActiveWorker>,
    capability_session_id_hash: &str,
) -> Result<String, String> {
    let mut matches = workers.iter().filter(|(_, worker)| {
        hash_identifier(&worker.lease.capability_session_id) == capability_session_id_hash
    });
    let account_id = matches
        .next()
        .map(|(account_id, _)| account_id.clone())
        .ok_or_else(|| "AS_F10_CAPABILITY_SESSION_NOT_FOUND".to_string())?;
    if matches.next().is_some() {
        return Err("AS_F10_CAPABILITY_SESSION_AMBIGUOUS".to_string());
    }
    Ok(account_id)
}

fn unpause_matching_worker(
    workers: &mut HashMap<String, ActiveWorker>,
    capability_session_id_hash: &str,
) {
    if let Ok(account_id) = matching_worker_account_id(workers, capability_session_id_hash) {
        if let Some(worker) = workers.get_mut(&account_id) {
            worker.paused = false;
        }
    }
}

fn lease_expired_control_ready(
    workers: &HashMap<String, ActiveWorker>,
    request: &CapabilityNegativeControlRequest,
) -> Result<bool, String> {
    let account_id = matching_worker_account_id(workers, &request.capability_session_id_hash)?;
    let worker = workers
        .get(&account_id)
        .ok_or_else(|| "AS_F10_CAPABILITY_SESSION_NOT_FOUND".to_string())?;
    if !worker.paused {
        return Err("GFE1_LEASE_EXPIRED_REQUIRES_PAUSED_WORKER".to_string());
    }
    Ok(lease_expiry_control_ready(
        lease_expiry_ms(&worker.lease)?,
        now_unix_ms(),
    ))
}

fn emit_lease_expired_control_from_worker(
    worker: &mut ActiveWorker,
    request: &CapabilityNegativeControlRequest,
) -> Result<CapabilityNegativeControlFacts, String> {
    let result = (|| {
        if !worker.paused {
            return Err("GFE1_LEASE_EXPIRED_REQUIRES_PAUSED_WORKER".to_string());
        }
        let before = execution_counters(worker)?;
        let source_lease = worker.lease.clone();
        let source_pull_cursor = worker.pull_cursor;
        let source_expires_at_ms = lease_expiry_ms(&source_lease)?;
        if !lease_expiry_control_ready(source_expires_at_ms, now_unix_ms()) {
            return Err("GFE1_LEASE_EXPIRY_NOT_REACHED".to_string());
        }

        let contracts = local_contracts(worker.surface, &worker.context.actor_ptid)?;
        let replacement = {
            let transport = worker.transport()?;
            transport.register(advertisement(&worker.context, &contracts, worker.surface))?
        };
        ensure_lease_identity(&worker.context, &replacement)?;
        ensure_replacement_lease(&source_lease, &replacement, now_unix_ms())?;

        worker.replace_lease(replacement)?;

        let (source_station, replay_station) = worker.transport()?.emit_expired_lease_pull_replay(
            &source_lease.capability_session_id,
            source_pull_cursor,
            PULL_LIMIT,
        )?;
        let lease_transition =
            lease_transition_facts(&source_lease, &worker.lease, worker.pull_cursor)?;
        Ok(CapabilityNegativeControlFacts {
            control: request.control.as_str(),
            availability: "available",
            unavailable_reason: None,
            capability_session_id_hash: request.capability_session_id_hash.clone(),
            worker_paused: Some(false),
            source_expires_at_ms: Some(source_expires_at_ms),
            before: before.clone(),
            station: Some(source_station.clone()),
            source_station: Some(source_station),
            replay_station: Some(replay_station),
            lease_transition: Some(lease_transition),
            after: before,
        })
    })();

    worker.paused = false;
    result.and_then(|mut facts| {
        facts.after = execution_counters(worker)?;
        Ok(facts)
    })
}

fn ensure_replacement_lease(
    source: &ClientCapabilityLease,
    replacement: &ClientCapabilityLease,
    now_ms: i64,
) -> Result<(), String> {
    if replacement.capability_session_id == source.capability_session_id
        || replacement.lease_id == source.lease_id
        || replacement.capability_set_hash != source.capability_set_hash
        || replacement.device_signing_key_id != source.device_signing_key_id
        || replacement.platform != source.platform
        || lease_expiry_ms(replacement)? <= now_ms
    {
        return Err("GFE1_REPLACEMENT_LEASE_MISMATCH".to_string());
    }
    Ok(())
}

fn lease_transition_facts(
    source: &ClientCapabilityLease,
    current: &ClientCapabilityLease,
    current_pull_cursor: u64,
) -> Result<CapabilityLeaseTransitionFacts, String> {
    Ok(CapabilityLeaseTransitionFacts {
        source_capability_session_id_hash: hash_identifier(&source.capability_session_id),
        source_lease_id_hash: hash_identifier(&source.lease_id),
        source_lease_revision: source.lease_revision,
        source_expires_at_ms: lease_expiry_ms(source)?,
        current_capability_session_id_hash: hash_identifier(&current.capability_session_id),
        current_lease_id_hash: hash_identifier(&current.lease_id),
        current_expires_at_ms: lease_expiry_ms(current)?,
        current_lease_revision: current.lease_revision,
        current_pull_cursor,
    })
}

fn execution_counters(worker: &ActiveWorker) -> Result<CapabilityExecutionCounters, String> {
    let side_effect_counts = tool_call_side_effect_counts(worker)?;
    Ok(CapabilityExecutionCounters {
        local_execution_attempt_count: worker
            .executor
            .as_ref()
            .map(|executor| executor.execution_attempt_count())
            .unwrap_or_default(),
        local_side_effect_count: side_effect_counts
            .iter()
            .map(|count| count.side_effect_count)
            .sum(),
    })
}

fn tool_call_side_effect_counts(
    worker: &ActiveWorker,
) -> Result<Vec<ToolCallSideEffectCount>, String> {
    worker
        .ledger
        .as_ref()
        .map(ReceiptLedger::side_effect_counts)
        .transpose()
        .map(Option::unwrap_or_default)
}

fn hash_identifier(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}

fn publish_worker_snapshot(
    target: &Mutex<Vec<CapabilityWorkerSnapshot>>,
    workers: &HashMap<String, ActiveWorker>,
) -> Result<(), String> {
    let mut next = workers
        .values()
        .map(|worker| {
            let tool_call_side_effect_counts = tool_call_side_effect_counts(worker)?;
            let local_side_effect_count = tool_call_side_effect_counts
                .iter()
                .map(|count| count.side_effect_count)
                .sum();
            Ok(CapabilityWorkerSnapshot {
                actor_ptid: worker.context.actor_ptid.clone(),
                device_id: worker.context.device_id.clone(),
                capability_session_id: worker.lease.capability_session_id.clone(),
                lease_id: worker.lease.lease_id.clone(),
                lease_revision: worker.lease.lease_revision,
                capability_set_hash: worker.lease.capability_set_hash.clone(),
                platform: worker.lease.platform,
                capability_ids: worker
                    .lease
                    .capabilities
                    .iter()
                    .map(|capability| capability.capability_id.clone())
                    .collect(),
                local_execution_attempt_count: worker
                    .executor
                    .as_ref()
                    .map(|executor| executor.execution_attempt_count())
                    .unwrap_or_default(),
                local_side_effect_count,
                tool_call_side_effect_counts,
                expires_at_ms: worker
                    .lease
                    .expires_at
                    .as_ref()
                    .map(|timestamp| {
                        timestamp.seconds.saturating_mul(1_000)
                            + i64::from(timestamp.nanos).div_euclid(1_000_000)
                    })
                    .unwrap_or_default(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    next.sort_by(|left, right| left.capability_session_id.cmp(&right.capability_session_id));
    let mut current = target
        .lock()
        .map_err(|_| "client capability worker snapshot lock poisoned".to_string())?;
    *current = next;
    Ok(())
}

const KEY_NOT_FOUND_BACKOFF: Duration = Duration::from_secs(5);

/// Resolves the workspace root a freshly registered worker declares. An
/// explicitly selected project root is honored only while it still exists;
/// a root that vanished since activation fails closed to the private sandbox
/// rather than blocking the whole capability worker.
fn workspace_root_for_registration(
    actor_ptid: &str,
    device_id: &str,
    desired_root: Option<PathBuf>,
) -> Result<PathBuf, String> {
    match desired_root {
        Some(path) if path.is_dir() => Ok(path),
        Some(path) => {
            tracing::warn!(
                actor = %actor_ptid,
                path = %path.display(),
                "selected workspace directory unavailable at registration; using private sandbox"
            );
            workspace_grants::provision_actor_workspace(actor_ptid, device_id)
        }
        None => workspace_grants::provision_actor_workspace(actor_ptid, device_id),
    }
}

fn reconcile_workers(
    state: &AppState,
    surface: ClientSurface,
    app: &Option<tauri::AppHandle>,
    workers: &mut HashMap<String, ActiveWorker>,
    enrollment_backoff: &mut HashMap<String, std::time::Instant>,
    desired_roots: &Mutex<HashMap<String, PathBuf>>,
    shell_modes: &Mutex<HashMap<String, Arc<AtomicU8>>>,
) {
    let mut desired = HashMap::new();
    let all_sessions = state.sessions.snapshot_all();
    if all_sessions.is_empty() {
        tracing::info!("capability supervisor: no window sessions registered");
    }
    for session in all_sessions {
        match worker_context(state.station.client(), state, session, app.clone()) {
            Ok(context) => {
                desired.insert(context.account_id.clone(), context);
            }
            Err(error) => tracing::warn!(
                error = %error,
                "client capability session is not ready for registration"
            ),
        }
    }

    let desired_accounts = desired.keys().cloned().collect::<HashSet<_>>();
    let stale_accounts = workers
        .keys()
        .filter(|account| !desired_accounts.contains(*account))
        .cloned()
        .collect::<Vec<_>>();
    for account in stale_accounts {
        discard_worker(
            workers,
            &account,
            ClientCapabilityLeaseRevokeReason::UserLogout,
        );
    }

    for (account_id, context) in desired {
        let identity_changed = workers
            .get(&account_id)
            .is_some_and(|worker| !worker.same_identity(&context));
        let connector_projection_changed = workers.get(&account_id).is_some_and(|worker| {
            connector_projection_changed(
                worker.connector_projection_epoch,
                oauth2::connector_projection_epoch(),
            )
        });
        let mcp_projection_changed = workers.get(&account_id).is_some_and(|worker| {
            worker.mcp_projection_epoch != crate::application::mcp::mcp_projection_epoch()
        });
        let plugin_projection_changed = workers.get(&account_id).is_some_and(|worker| {
            worker.plugin_projection_epoch
                != crate::application::extensibility::cutover::projection_epoch()
        });
        if identity_changed
            || connector_projection_changed
            || mcp_projection_changed
            || plugin_projection_changed
        {
            discard_worker(
                workers,
                &account_id,
                if identity_changed {
                    ClientCapabilityLeaseRevokeReason::StationSwitch
                } else {
                    ClientCapabilityLeaseRevokeReason::AdminPolicy
                },
            );
            enrollment_backoff.remove(&account_id);
        }
        if workers.contains_key(&account_id) {
            continue;
        }
        if let Some(cooldown_until) = enrollment_backoff.get(&account_id) {
            if cooldown_until.elapsed() < KEY_NOT_FOUND_BACKOFF {
                continue;
            }
            enrollment_backoff.remove(&account_id);
        }
        let scope_key = workspace_scope_key(&context.actor_ptid, &context.device_id);
        let desired_root = desired_roots
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&scope_key)
            .cloned();
        let desired_root = match desired_root {
            Some(root) => Some(root),
            None => match workspace_choices::load_active_root(
                &context.actor_ptid,
                &context.device_id,
            ) {
                Ok(Some(root)) => Some(root),
                Ok(None) => {
                    // First run only: when workspace-choices.json is absent the
                    // app-managed default root is created and persisted. An
                    // existing file with an empty/invalid active locator (user
                    // cancellation) stays untouched; the helper re-stats to
                    // distinguish those cases and fails closed on corruption.
                    match workspace_choices::ensure_first_run_default_root(
                        &context.actor_ptid,
                        &context.device_id,
                    ) {
                        Ok(root) => root,
                        Err(error) => {
                            tracing::warn!(
                                account = %account_id,
                                error = %error,
                                "cannot provision first-run default workspace"
                            );
                            enrollment_backoff.insert(account_id, std::time::Instant::now());
                            continue;
                        }
                    }
                }
                Err(error) => {
                    tracing::warn!(account = %account_id, error = %error, "cannot restore workspace selection");
                    enrollment_backoff.insert(account_id, std::time::Instant::now());
                    continue;
                }
            },
        };
        let shell_handle = {
            let mut modes = shell_modes
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            modes
                .entry(scope_key)
                .or_insert_with(|| Arc::new(AtomicU8::new(0)))
                .clone()
        };
        match ActiveWorker::register(context, surface, desired_root, shell_handle) {
            Ok(worker) => {
                workers.insert(account_id, worker);
            }
            Err(error) => {
                if error.contains("command error 2") {
                    tracing::info!(
                        account = %account_id,
                        "capability lease blocked by pending device enrollment, backing off"
                    );
                    enrollment_backoff.insert(account_id, std::time::Instant::now());
                } else {
                    tracing::warn!(
                        account = %account_id,
                        error = %error,
                        "client capability lease registration failed"
                    );
                }
            }
        }
    }
}

fn connector_projection_changed(registered_epoch: u64, current_epoch: u64) -> bool {
    registered_epoch != current_epoch
}

// Removes a worker and closes both sides of its capability scope: a
// best-effort Station revoke plus deletion of the reusable local session
// grants. Local cleanup runs even when the parent auth session is already
// dead and Station rejects the revoke (renderer reload takeover), so a
// replaced or expired worker can never leave grants a stale session could
// resolve; Station-side lease expiry remains the final backstop.
fn discard_worker(
    workers: &mut HashMap<String, ActiveWorker>,
    account_id: &str,
    reason: ClientCapabilityLeaseRevokeReason,
) {
    if let Some(mut worker) = workers.remove(account_id) {
        if let Err(error) = worker.revoke(reason) {
            tracing::warn!(
                actor = %worker.context.actor_ptid,
                device = %worker.context.device_id,
                error = %error,
                "client capability lease revoke failed; Station expiry remains authoritative"
            );
        }
        // Remove the reusable local lease grants so a stale session cannot be
        // resolved after teardown; expiry sweep remains the backstop.
        if let Some(resources) = worker.resources.as_ref() {
            if let Err(error) = resources.delete_session_grants(&worker.lease.capability_session_id)
            {
                tracing::warn!(
                    actor = %worker.context.actor_ptid,
                    device = %worker.context.device_id,
                    session = %worker.lease.capability_session_id,
                    error = %error,
                    "client capability grant cleanup failed; expiry sweep remains authoritative"
                );
            }
        }
    }
}

fn stop_all(
    workers: &mut HashMap<String, ActiveWorker>,
    reason: ClientCapabilityLeaseRevokeReason,
) {
    let accounts = workers.keys().cloned().collect::<Vec<_>>();
    for account in accounts {
        discard_worker(workers, &account, reason);
    }
}

fn worker_context(
    station_client: &StationClient,
    state: &AppState,
    session: ActiveSession,
    app: Option<tauri::AppHandle>,
) -> Result<WorkerContext, String> {
    if session.account_id.trim().is_empty()
        || session.jwt.trim().is_empty()
        || !session.actor.ptid.starts_with("ptid:")
    {
        return Err(
            "DESIGN_AMENDMENT_REQUIRED: active session has no canonical actor binding".to_string(),
        );
    }
    let engine = state
        .messaging_engines
        .get(&session.account_id)?
        .ok_or_else(|| {
            let keys = state.messaging_engines.profile_ids().unwrap_or_default();
            format!(
                "DESIGN_AMENDMENT_REQUIRED: active session has no actor-device engine \
                 (session.account_id={:?}, engines={:?})",
                session.account_id, keys
            )
        })?;
    if engine.endpoint().ptid != session.actor.ptid || engine.endpoint().device_id.trim().is_empty()
    {
        return Err(
            "DESIGN_AMENDMENT_REQUIRED: session and actor-device endpoint disagree".to_string(),
        );
    }
    let (signing_key_id, signing_key) = engine
        .device_signing_identity()?
        .ok_or_else(|| "device signing identity not yet enrolled".to_string())?;
    let station_scope = station_client
        .active_scope()
        .ok_or_else(|| "client capability Station scope is unavailable".to_string())?;
    Ok(WorkerContext {
        station_client: station_client.clone(),
        station_scope,
        account_id: session.account_id,
        actor_ptid: session.actor.ptid,
        device_id: engine.endpoint().device_id.clone(),
        token: session.jwt,
        signing_key_id,
        signing_key,
        app,
    })
}

fn advertisement(
    context: &WorkerContext,
    contracts: &[CapabilityContract],
    surface: ClientSurface,
) -> ClientCapabilityAdvertisement {
    let plugin_definitions =
        crate::application::extensibility::cutover::plugin_definition_index(&context.actor_ptid)
            .unwrap_or_default();
    advertisement_from_capabilities(
        context,
        contracts
            .iter()
            .map(|contract| ClientCapability {
                capability_id: contract.capability_id.clone(),
                schema_version: contract.schema_version.clone(),
                permission: CapabilityPermissionState::Granted as i32,
                permission_kind: permission_kind_for_capability(&contract.capability_id) as i32,
                constraints: Some(CapabilityConstraints {
                    max_request_bytes: contract.max_argument_bytes as u64,
                    max_result_bytes: contract.max_result_bytes as u64,
                    allowed_resource_kinds: resource_kinds(&contract.capability_id),
                }),
                plugin_definition_json: plugin_definitions
                    .get(&(
                        contract.capability_id.clone(),
                        contract.schema_version.clone(),
                    ))
                    .cloned()
                    .unwrap_or_default(),
            })
            .collect(),
        surface,
    )
}

fn advertisement_from_capabilities(
    context: &WorkerContext,
    capabilities: Vec<ClientCapability>,
    surface: ClientSurface,
) -> ClientCapabilityAdvertisement {
    ClientCapabilityAdvertisement {
        advertisement_id: format!("capability_advertisement_{}", ulid::Ulid::new()),
        platform: surface.platform() as i32,
        capabilities,
        connection_id: format!(
            "{}:{}:{}",
            surface.connection_prefix(),
            std::process::id(),
            context.device_id
        ),
        device_signing_key_id: context.signing_key_id.clone(),
        device_id: context.device_id.clone(),
    }
}

fn permission_kind_for_capability(capability_id: &str) -> CapabilityPermissionKind {
    match capability_id {
        "computer.observe" => CapabilityPermissionKind::ScreenCapture,
        "filesystem.read" | "filesystem.list" | "filesystem.write" | "filesystem.edit"
        | "filesystem.glob" | "filesystem.search" | "filesystem.patch" | "shell.execute"
        | "shell.allowlist" => CapabilityPermissionKind::Filesystem,
        "clipboard.read" | "clipboard.write" => CapabilityPermissionKind::Clipboard,
        _ => CapabilityPermissionKind::Unspecified,
    }
}

fn local_contracts(
    surface: ClientSurface,
    actor_ptid: &str,
) -> Result<Vec<CapabilityContract>, String> {
    let mut contracts = Vec::new();
    if surface == ClientSurface::Desktop {
        // Register exactly the kernel triples the dispatch arm resolves.
        let root = crate::application::extensibility::cutover::plugins_root()?;
        let store =
            crate::application::extensibility::install::records::PluginSourceStore::new(&root);
        crate::application::extensibility::cutover::ensure_legacy_imported(&root, &store)?;
        contracts.extend(
            crate::application::extensibility::migration::legacy_executor::list_imported_capabilities(
                &store,
                actor_ptid,
            )?
            .into_iter()
            .map(|item| CapabilityContract {
                capability_id: item.refs.capability_id,
                schema_version: item.refs.version,
                max_argument_bytes: MAX_ARGUMENT_BYTES,
                max_result_bytes: MAX_RESULT_BYTES as usize,
                supports_external_idempotency: false,
            }),
        );
        contracts.extend(
            [
                "filesystem.read",
                "filesystem.list",
                "filesystem.write",
                "filesystem.edit",
                "filesystem.glob",
                "filesystem.search",
                "filesystem.patch",
                "clipboard.read",
                "clipboard.write",
                "shell.execute",
                "shell.allowlist",
            ]
            .into_iter()
            .map(|capability_id| CapabilityContract {
                capability_id: capability_id.to_string(),
                schema_version: tools::builtin_capability_version(capability_id)
                    .expect("compiled builtin capability version"),
                max_argument_bytes: MAX_ARGUMENT_BYTES,
                max_result_bytes: MAX_RESULT_BYTES as usize,
                supports_external_idempotency: cfg!(feature = "acceptance-webdriver")
                    && capability_id == "clipboard.read",
            }),
        );
        // Versioned managed Skill resources retain their original owner.
        contracts.push(CapabilityContract {
            capability_id: "skill.resource.read".into(),
            schema_version: "1".into(),
            max_argument_bytes: MAX_ARGUMENT_BYTES,
            max_result_bytes: MAX_RESULT_BYTES as usize,
            supports_external_idempotency: false,
        });
        contracts.extend(
            crate::application::mcp::mcp_client_capability_contracts(actor_ptid)?
                .into_iter()
                .map(|(capability_id, schema_version)| CapabilityContract {
                    capability_id,
                    schema_version,
                    max_argument_bytes: MAX_ARGUMENT_BYTES,
                    max_result_bytes: MAX_RESULT_BYTES as usize,
                    supports_external_idempotency: false,
                }),
        );
        // Browser capabilities are advertised only when the managed host is
        // actually launchable and version-verified; config/MCP presence is
        // never readiness (TW-D6).
        if crate::application::browser::host_is_available() {
            for capability_id in ["browser.observe", "browser.interact", "browser.debug.observe", "browser.debug.interact"] {
                contracts.push(CapabilityContract {
                    capability_id: capability_id.to_string(),
                    schema_version: tools::builtin_capability_version(capability_id)
                        .ok_or("BROWSER_CAPABILITY_DEFINITION_REQUIRED")?,
                    max_argument_bytes: MAX_ARGUMENT_BYTES,
                    max_result_bytes: MAX_RESULT_BYTES as usize,
                    supports_external_idempotency: false,
                });
            }
        }
        if crate::application::computer_use::is_available() {
            for capability_id in ["computer.observe", "computer.interact"] {
                contracts.push(CapabilityContract {
                    capability_id: capability_id.into(),
                    schema_version: tools::builtin_capability_version(capability_id)
                        .ok_or("COMPUTER_CAPABILITY_DEFINITION_REQUIRED")?,
                    max_argument_bytes: MAX_ARGUMENT_BYTES,
                    max_result_bytes: MAX_RESULT_BYTES as usize,
                    supports_external_idempotency: false,
                });
            }
        }
    }
    contracts.extend(
        oauth2::connector_capability_contracts(actor_ptid)?
            .into_iter()
            .map(|(capability_id, schema_version)| CapabilityContract {
                capability_id,
                schema_version,
                max_argument_bytes: MAX_ARGUMENT_BYTES,
                max_result_bytes: MAX_RESULT_BYTES as usize,
                supports_external_idempotency: false,
            }),
    );
    contracts.sort_by(|left, right| {
        left.capability_id
            .cmp(&right.capability_id)
            .then_with(|| left.schema_version.cmp(&right.schema_version))
    });
    Ok(contracts)
}

fn resource_kinds(capability_id: &str) -> Vec<String> {
    match capability_id {
        "filesystem.read" | "filesystem.list" | "filesystem.write" | "filesystem.edit"
        | "filesystem.glob" | "filesystem.search" | "filesystem.patch" | "shell.execute"
        | "shell.allowlist" => vec!["workspace".to_string()],
        _ => Vec::new(),
    }
}

fn ensure_lease_identity(
    context: &WorkerContext,
    lease: &ClientCapabilityLease,
) -> Result<(), String> {
    if lease.ptid != context.actor_ptid
        || lease.device_id != context.device_id
        || lease.device_signing_key_id != context.signing_key_id
    {
        return Err("CLIENT_CAPABILITY_LEASE_IDENTITY_MISMATCH".to_string());
    }
    Ok(())
}

fn execution_lease(
    context: &WorkerContext,
    lease: &ClientCapabilityLease,
) -> Result<ExecutionLease, String> {
    ensure_lease_identity(context, lease)?;
    Ok(ExecutionLease {
        station_peer_id: context.station_scope.station_peer_id.clone(),
        actor_ptid: context.actor_ptid.clone(),
        device_id: context.device_id.clone(),
        capability_session_id: lease.capability_session_id.clone(),
        executor_lease_id: lease.lease_id.clone(),
        lease_revision: lease.lease_revision,
        expires_at_ms: lease_expiry_ms(lease)?,
        revoked: false,
    })
}

fn recover_persisted_receipts(
    context: &WorkerContext,
    ledger: &ReceiptLedger,
    resources: &ResourceRegistry,
    executor: &LocalCapabilityExecutor,
) -> Result<(), String> {
    resources.delete_expired(now_unix_ms())?;
    for record in ledger.list()? {
        if record.station_peer_id != context.station_scope.station_peer_id {
            tracing::warn!(
                tool_call_id = %record.envelope.tool_call_id,
                receipt_station_peer_id = %record.station_peer_id,
                active_station_peer_id = %context.station_scope.station_peer_id,
                "persisted client capability receipt belongs to another Station; recovery deferred"
            );
            continue;
        }
        let envelope = record.envelope;
        let recovery_lease = receipt_recovery_lease(
            &record.station_peer_id,
            &context.actor_ptid,
            &context.device_id,
            &envelope,
        );
        let transport = CapabilityStationTransport::new(
            &context.station_client,
            &context.actor_ptid,
            &context.device_id,
            &context.token,
            &context.signing_key_id,
            &context.signing_key,
        )?;
        let fenced = FencedExecutor::new(
            &recovery_lease,
            ledger,
            resources,
            &context.signing_key_id,
            &context.signing_key,
            executor,
            &transport,
        );
        match fenced.consume(envelope) {
            Ok(_) => {}
            Err(error) if error == "CLIENT_CAPABILITY_RECONCILIATION_DEADLINE_EXPIRED" => {}
            Err(error) => {
                tracing::warn!(
                    station_peer_id = %record.station_peer_id,
                    error = %error,
                    "persisted client capability receipt recovery deferred"
                );
            }
        }
    }
    Ok(())
}

fn lease_expiry_ms(lease: &ClientCapabilityLease) -> Result<i64, String> {
    let value = lease
        .expires_at
        .as_ref()
        .ok_or_else(|| "CLIENT_CAPABILITY_LEASE_EXPIRY_REQUIRED".to_string())?;
    if value.seconds < 0 || !(0..1_000_000_000).contains(&value.nanos) {
        return Err("CLIENT_CAPABILITY_LEASE_EXPIRY_INVALID".to_string());
    }
    value
        .seconds
        .checked_mul(1_000)
        .and_then(|seconds| seconds.checked_add(i64::from(value.nanos) / 1_000_000))
        .ok_or_else(|| "CLIENT_CAPABILITY_LEASE_EXPIRY_INVALID".to_string())
}

fn advance_pull_cursor(
    current: u64,
    consumed_sequence: u64,
    response_last_sequence: u64,
) -> Result<u64, String> {
    if consumed_sequence <= current || consumed_sequence > response_last_sequence {
        return Err("CLIENT_CAPABILITY_PULL_CURSOR_INVALID".to_string());
    }
    Ok(consumed_sequence)
}

fn finalize_pull_cursor(
    consumed_sequence: u64,
    response_last_sequence: u64,
    had_requests: bool,
) -> Result<u64, String> {
    if had_requests && response_last_sequence < consumed_sequence {
        return Err("CLIENT_CAPABILITY_PULL_CURSOR_REGRESSION".to_string());
    }
    Ok(consumed_sequence)
}

fn requires_worker_replacement(error: &str) -> bool {
    error == "CLIENT_CAPABILITY_LEASE_EXPIRED"
        || error == "CLIENT_CAPABILITY_RENEW_RESPONSE_MISMATCH"
        || error == ACCEPTANCE_RECOVERY_RESTART_REQUIRED
        || error == STATION_TAKEOVER_REQUIRED
        || error.contains("Station rejected capability pull")
        || error.contains("Station rejected capability lease renewal")
}

fn classify_worker_execution_error(error: String, hook: Option<&ExecutorAcceptanceHook>) -> String {
    if error == ACCEPTANCE_WORKER_INTERRUPTED
        && hook.is_some_and(|hook| {
            hook.family == CapabilityAcceptanceScenarioFamily::GovernedToolJ03
                && hook.barrier == ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL
        })
    {
        return ACCEPTANCE_RECOVERY_RESTART_REQUIRED.to_string();
    }
    error
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LeaseTickDecision {
    Paused,
    Expired,
    Renew,
    Pull,
}

fn lease_tick_decision(paused: bool, expires_at_ms: i64, now_ms: i64) -> LeaseTickDecision {
    if paused {
        LeaseTickDecision::Paused
    } else if expires_at_ms <= now_ms {
        LeaseTickDecision::Expired
    } else if expires_at_ms - now_ms <= RENEW_BEFORE_EXPIRY_MS {
        LeaseTickDecision::Renew
    } else {
        LeaseTickDecision::Pull
    }
}

fn lease_expiry_control_ready(expires_at_ms: i64, now_ms: i64) -> bool {
    now_ms >= expires_at_ms.saturating_add(LEASE_EXPIRY_SETTLE_DELAY_MS)
}

fn token_digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

pub(super) fn now_unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::station_runtime::client::{
        ReplayPolicy, StationRequest, StationRequestBody, StationRequestExecutor, StationResponse,
        StationTransportError, StationTransportPolicy, TrafficClass,
    };
    use crate::model::agent::{
        CompleteTurnArtifactUploadResponse, ListTurnArtifactsResponse,
        PrepareTurnArtifactUploadResponse, PullClientCapabilityRequestsResponse,
        RenewClientCapabilityLeaseResponse, SubmitClientCapabilityReceiptRequest,
        SubmitClientCapabilityReceiptResponse, ToolArtifactRole, ToolArtifactSource, TurnArtifact,
        TurnArtifactKind, TurnArtifactLocator,
    };
    use prost::Message;

    struct HookControlTransport {
        prepared: AtomicBool,
        joined: AtomicBool,
        cleanup: Arc<AtomicBool>,
    }

    impl StationRequestExecutor for HookControlTransport {
        fn execute(
            &self,
            request: StationRequest,
        ) -> Result<StationResponse, StationTransportError> {
            let StationRequestBody::Bytes(bytes) = request.body else {
                panic!("original device command requires its protobuf body");
            };
            let body = match request.path_and_query.as_str() {
                "/sub-agent/agent/capability/receipt" => {
                    let submitted =
                        SubmitClientCapabilityReceiptRequest::decode(bytes.as_slice()).unwrap();
                    assert!(submitted.command_proof.is_some());
                    assert_eq!(
                        submitted.receipt.unwrap().status,
                        ClientCapabilityReceiptStatus::Prepared as i32
                    );
                    self.prepared.store(true, Ordering::Release);
                    SubmitClientCapabilityReceiptResponse {
                        accepted: true,
                        ..Default::default()
                    }
                    .encode_to_vec()
                }
                "/sub-agent/agent/capability/requests/pull" => {
                    let pull = crate::model::agent::PullClientCapabilityRequestsRequest::decode(
                        bytes.as_slice(),
                    )
                    .unwrap();
                    assert!(pull.command_proof.is_some());
                    assert_eq!(pull.capability_session_id, "hook-session");
                    assert_eq!(pull.device_id, "device-1");
                    assert_eq!(pull.executions.len(), 1);
                    let state = pull.executions[0].clone();
                    assert_eq!(state.request_id, "hook-request");
                    assert_eq!(state.tool_call_id, "hook-tool");
                    assert_eq!(state.payload_hash, "hook-payload");
                    if state.execution_joined {
                        assert!(
                            self.cleanup.load(Ordering::Acquire),
                            "join cannot precede real process cleanup"
                        );
                        assert!(
                            !self.joined.swap(true, Ordering::AcqRel),
                            "joined execution must not replay work"
                        );
                    } else {
                        assert!(
                            self.prepared.load(Ordering::Acquire),
                            "original control must follow PREPARED acknowledgement"
                        );
                    }
                    PullClientCapabilityRequestsResponse {
                        execution_controls: vec![
                            crate::model::agent::ClientCapabilityExecutionControl {
                                execution: Some(state),
                                stop_requested: true,
                                reason: "hook_caller_cancelled".into(),
                            },
                        ],
                        ..Default::default()
                    }
                    .encode_to_vec()
                }
                path => panic!("unexpected Hook device transport: {path}"),
            };
            Ok(StationResponse {
                status: 200,
                headers: Default::default(),
                body: Box::new(std::io::Cursor::new(body)),
            })
        }
        fn active_scope(&self) -> Option<StationRequestScope> {
            Some(StationRequestScope {
                station_peer_id: "station-a".into(),
                lifecycle_generation: 7,
            })
        }
        fn active_station_peer_id(&self) -> Option<String> {
            Some("station-a".into())
        }
        fn active_endpoint_origin(&self) -> Option<String> {
            None
        }
    }

    fn hook_device_envelope() -> ClientCapabilityRequest {
        ClientCapabilityRequest {
            request_id: "hook-request".into(),
            tool_call_id: "hook-tool".into(),
            capability_session_id: "hook-session".into(),
            target_device_id: "device-1".into(),
            dispatch_sequence: 1,
            fencing_token: 2,
            payload_hash: "hook-payload".into(),
            capability_lease_revision: 1,
            hook_input: Some(crate::model::agent::AgentHookToolInput {
                hook_run_id: "original-hook".into(),
                action_kind: "command".into(),
                payload_json: br#"{"event":"PreToolUse"}"#.to_vec(),
            }),
            ..Default::default()
        }
    }

    #[test]
    fn hook_device_prepared_reads_original_stop_before_effect_without_relocking_gate() {
        let mut worker = test_worker("station-a", 7);
        let transport = Arc::new(HookControlTransport {
            prepared: AtomicBool::new(false),
            joined: AtomicBool::new(false),
            cleanup: Arc::new(AtomicBool::new(false)),
        });
        worker.context.station_client = StationClient::new(transport.clone());
        worker
            .context
            .station_client
            .set_device_id(worker.context.device_id.clone());
        let envelope = hook_device_envelope();
        let control = Arc::new(client_capability_core::control::ExecutionControl::default());
        let receipt = ClientCapabilityReceipt {
            status: ClientCapabilityReceiptStatus::Prepared as i32,
            ..Default::default()
        };
        let _preparation = worker.lease_gate.lock().unwrap();
        // New owner wiring: the crate LiveReceiptReporter owns the gate and
        // receipt submission; the desktop adapter projects the original hook
        // stop control after the PREPARED acknowledgement without relocking.
        let station_transport = worker.transport().unwrap();
        let receipt_transport = ReceiptSubmissionTransport(&station_transport);
        let reporter = DesktopCapabilityReporter {
            shared: LiveReceiptReporter {
                transport: &receipt_transport,
                envelope: &envelope,
                signing_key_id: &worker.context.signing_key_id,
                signing_key: &worker.context.signing_key,
                gate: &worker.lease_gate,
                revision: &worker.live_revision,
                revoked: &worker.live_revoked,
            },
            transport: &station_transport,
            context: &worker.context,
            envelope: &envelope,
            control: &control,
        };
        reporter.submit(&receipt).unwrap();
        assert!(control.cancelled.load(Ordering::Acquire));
        assert!(transport.prepared.load(Ordering::Acquire));
        assert!(!transport.joined.load(Ordering::Acquire));
        assert!(!worker.live_revoked.load(Ordering::Acquire));
    }

    #[cfg(unix)]
    #[test]
    fn hook_device_original_control_kills_real_process_then_reports_join_once() {
        let mut worker = test_worker("station-a", 7);
        worker.lease = test_lease("hook-session", "hook-lease", 1, now_unix_ms() + 120_000);
        let cleanup = Arc::new(AtomicBool::new(false));
        let transport = Arc::new(HookControlTransport {
            prepared: AtomicBool::new(true),
            joined: AtomicBool::new(false),
            cleanup: cleanup.clone(),
        });
        worker.context.station_client = StationClient::new(transport.clone());
        worker
            .context
            .station_client
            .set_device_id(worker.context.device_id.clone());
        let envelope = hook_device_envelope();
        let control = Arc::new(client_capability_core::control::ExecutionControl::default());
        control.bind_execution_deadline(5_000, 0).unwrap();
        let running = control.clone();
        let thread = thread::spawn(move || {
            let output = crate::application::tools::shell_process::spawn_shell(
                "/bin/sh",
                &["-c".into(), "printf ready; sleep 30".into()],
                std::path::Path::new("/tmp"),
                tools::ShellMode::FullAccess,
                5_000,
                Some(running),
            )
            .map_err(|error| error.to_string())?;
            assert_eq!(output["cancelled"], true);
            assert_eq!(output["cleanup_confirmed"], true);
            cleanup.store(true, Ordering::Release);
            Ok(ConsumeOutcome {
                receipt: ClientCapabilityReceipt::default(),
                duplicate: false,
                side_effect_executed: true,
            })
        });
        worker.execution = Some(WorkerExecution {
            envelope,
            last_sequence: 1,
            control: control.clone(),
            thread,
        });
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while control.stdout_bytes.load(Ordering::Acquire) == 0 {
            assert!(
                std::time::Instant::now() < deadline,
                "actual original process did not start"
            );
            thread::yield_now();
        }
        let state = worker.execution.as_ref().unwrap().state();
        let response = worker
            .transport()
            .unwrap()
            .pull_with_executions("hook-session", 0, 1, vec![state.clone()])
            .unwrap();
        apply_execution_controls(
            &state,
            &control,
            Some(&worker.lease_gate),
            response.execution_controls,
        )
        .unwrap();
        while !worker.execution.as_ref().unwrap().thread.is_finished() {
            assert!(
                std::time::Instant::now() < deadline,
                "owned process did not cancel and join"
            );
            thread::yield_now();
        }
        worker.tick(&Mutex::new(HashMap::new())).unwrap();
        assert!(transport.joined.load(Ordering::Acquire));
        assert_eq!(worker.pull_cursor, 1);
        assert!(worker.execution.is_none());
        worker.tick(&Mutex::new(HashMap::new())).unwrap();
        assert!(!worker.live_revoked.load(Ordering::Acquire));
    }

    struct BlockedArtifactUpload {
        gate: Arc<Mutex<()>>,
        artifact: TurnArtifact,
        receipt: Mutex<Option<ClientCapabilityReceipt>>,
        renewed: ClientCapabilityLease,
        upload_origin: String,
        completed: AtomicBool,
    }

    impl StationRequestExecutor for BlockedArtifactUpload {
        fn execute(
            &self,
            request: StationRequest,
        ) -> Result<StationResponse, StationTransportError> {
            let body = match request.path_and_query.as_str() {
                "/sub-agent/agent/capability/receipt" => {
                    assert!(
                        self.gate.try_lock().is_err(),
                        "receipt acceptance must hold the gate"
                    );
                    let StationRequestBody::Bytes(bytes) = request.body else {
                        panic!("signed receipt must use a protobuf body");
                    };
                    let submitted =
                        SubmitClientCapabilityReceiptRequest::decode(bytes.as_slice()).unwrap();
                    assert!(submitted.command_proof.is_some());
                    *self.receipt.lock().unwrap() = submitted.receipt;
                    SubmitClientCapabilityReceiptResponse {
                        accepted: true,
                        ..Default::default()
                    }
                    .encode_to_vec()
                }
                "/sub-agent/agent/turn/artifact/list" => ListTurnArtifactsResponse {
                    artifacts: vec![self.artifact.clone()],
                }
                .encode_to_vec(),
                "/sub-agent/agent/turn/artifact/upload/prepare" => {
                    assert!(
                        self.receipt.lock().unwrap().is_some(),
                        "upload must follow accepted receipt"
                    );
                    PrepareTurnArtifactUploadResponse {
                        artifact: Some(self.artifact.clone()),
                        upload_endpoint: "/sub-oss/upload".into(),
                        complete_endpoint: "/sub-agent/agent/turn/artifact/upload/complete".into(),
                    }
                    .encode_to_vec()
                }
                "/sub-oss/upload" => {
                    assert_eq!(request.traffic_class, TrafficClass::Bulk);
                    assert_eq!(
                        request.timeout,
                        StationTransportPolicy::TurnExecution.timeout()
                    );
                    assert_eq!(request.replay_policy, ReplayPolicy::Never);
                    let StationRequestBody::Reader {
                        reader,
                        content_length,
                    } = request.body
                    else {
                        panic!("original upload must retain its streaming reader");
                    };
                    let response = reqwest::blocking::Client::builder()
                        .timeout(Duration::from_secs(20))
                        .build()
                        .unwrap()
                        .post(format!("{}/sub-oss/upload", self.upload_origin))
                        .headers(request.headers)
                        .body(reqwest::blocking::Body::sized(reader, content_length))
                        .send()
                        .unwrap();
                    let status = response.status().as_u16();
                    let headers = response.headers().clone();
                    let body = response.bytes().unwrap().to_vec();
                    return Ok(StationResponse {
                        status,
                        headers,
                        body: Box::new(std::io::Cursor::new(body)),
                    });
                }
                "/sub-agent/agent/turn/artifact/upload/complete" => {
                    self.completed.store(true, Ordering::Release);
                    let mut artifact = self.artifact.clone();
                    artifact.locator.as_mut().unwrap().station_object_ref =
                        "private/original".into();
                    CompleteTurnArtifactUploadResponse {
                        artifact: Some(artifact),
                    }
                    .encode_to_vec()
                }
                "/sub-agent/agent/capability/lease/renew" => RenewClientCapabilityLeaseResponse {
                    lease: Some(self.renewed.clone()),
                    ..Default::default()
                }
                .encode_to_vec(),
                "/sub-agent/agent/capability/requests/pull" => {
                    PullClientCapabilityRequestsResponse::default().encode_to_vec()
                }
                path => panic!("unexpected receipt upload request: {path}"),
            };
            Ok(StationResponse {
                status: 200,
                headers: Default::default(),
                body: Box::new(std::io::Cursor::new(body)),
            })
        }

        fn active_scope(&self) -> Option<StationRequestScope> {
            Some(StationRequestScope {
                station_peer_id: "station-a".into(),
                lifecycle_generation: 7,
            })
        }
        fn active_station_peer_id(&self) -> Option<String> {
            Some("station-a".into())
        }
        fn active_endpoint_origin(&self) -> Option<String> {
            None
        }
    }

    #[test]
    fn terminal_artifact_bulk_http_delay_releases_gate_for_renewal_and_polling() {
        for fail in [false, true] {
            let mut worker = test_worker("station-a", 7);
            worker.context.actor_ptid = format!("ptid:person:upload-{}", ulid::Ulid::new());
            worker.lease = test_lease("session", "lease", 1, now_unix_ms() + 30_000);
            worker.lease.ptid = worker.context.actor_ptid.clone();
            worker.lease.device_id = worker.context.device_id.clone();
            worker.live_revision.store(1, Ordering::Release);
            let mut renewed = worker.lease.clone();
            renewed.lease_revision = 2;
            let original = b"exact original tool output\r\n";
            // The upload path re-resolves the stored artifact through the same
            // desktop resource registry composition (resolve_local_artifact),
            // so the fixture keeps the canonical encrypted registry entry.
            let registry =
                crate::application::desktop_executor_worker::storage::open_resource_registry(
                    &worker.context.actor_ptid,
                    &worker.context.device_id,
                )
                .unwrap();
            let local = registry
                .store_tool_artifact(
                    original,
                    "stdout.log",
                    "text/plain",
                    ToolArtifactSource {
                        conversation_id: "topic".into(),
                        device_id: worker.context.device_id.clone(),
                        turn_id: "turn".into(),
                        tool_call_id: "call".into(),
                        request_id: "request".into(),
                        attempt_id: "attempt".into(),
                        capability_session_id: "session".into(),
                        fencing_token: 7,
                        role: ToolArtifactRole::Output as i32,
                    },
                )
                .unwrap();
            let artifact = TurnArtifact {
                artifact_id: local.artifact_ref.clone(),
                conversation_id: "topic".into(),
                turn_id: "turn".into(),
                tool_call_id: "call".into(),
                name: local.name.clone(),
                mime_type: local.mime_type.clone(),
                size: local.size,
                sha256: local.sha256.clone(),
                tool_source: local.tool_source.clone(),
                kind: TurnArtifactKind::File as i32,
                locator: Some(TurnArtifactLocator {
                    client_local_ref: local.artifact_ref.clone(),
                    client_device_id: worker.context.device_id.clone(),
                    ..Default::default()
                }),
                ..Default::default()
            };
            let receipt = ClientCapabilityReceipt {
                status: ClientCapabilityReceiptStatus::Applied as i32,
                artifacts: vec![artifact.clone()],
                ..Default::default()
            };
            let (entered, upload_entered) = mpsc::sync_channel(1);
            let (release_upload, release) = mpsc::sync_channel(1);
            let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
            let upload_origin = format!("http://{}", server.server_addr());
            let http = thread::spawn(move || {
                let mut request = server
                    .recv_timeout(Duration::from_secs(15))
                    .unwrap()
                    .unwrap();
                assert_eq!(request.url(), "/sub-oss/upload");
                assert_eq!(request.method(), &tiny_http::Method::Post);
                let length = request.body_length().unwrap();
                let content_type = request
                    .headers()
                    .iter()
                    .find(|header| header.field.equiv("Content-Type"))
                    .unwrap()
                    .value
                    .to_string();
                assert!(content_type.starts_with("multipart/form-data; boundary="));
                let mut wire = Vec::new();
                request.as_reader().read_to_end(&mut wire).unwrap();
                assert_eq!(wire.len(), length);
                assert_eq!(
                    wire.windows(original.len())
                        .filter(|part| *part == original)
                        .count(),
                    1
                );
                let fields = String::from_utf8(wire).unwrap();
                for expected in [
                    "name=\"bucket\"\r\n\r\npersonal\r\n",
                    "name=\"visibility\"\r\n\r\nprivate\r\n",
                    "filename=\"stdout.log\"\r\nContent-Type: text/plain\r\n",
                ] {
                    assert!(
                        fields.contains(expected),
                        "multipart original scope or MIME changed"
                    );
                }
                entered.send(()).unwrap();
                release.recv_timeout(Duration::from_secs(5)).unwrap();
                request
                    .respond(
                        tiny_http::Response::from_string(if fail {
                            "original upload unavailable"
                        } else {
                            r#"{"key":"private/original"}"#
                        })
                        .with_status_code(if fail { 503 } else { 200 }),
                    )
                    .unwrap();
            });
            let transport = Arc::new(BlockedArtifactUpload {
                gate: worker.lease_gate.clone(),
                artifact,
                receipt: Mutex::new(None),
                renewed,
                upload_origin,
                completed: AtomicBool::new(false),
            });
            worker.context.station_client = StationClient::new(transport.clone());
            worker
                .context
                .station_client
                .set_device_id(worker.context.device_id.clone());
            let context = worker.context.clone();
            let gate = worker.lease_gate.clone();
            let revision = worker.live_revision.clone();
            let revoked = worker.live_revoked.clone();
            let control = Arc::new(client_capability_core::control::ExecutionControl::default());
            let envelope = ClientCapabilityRequest {
                capability_lease_revision: 1,
                ..Default::default()
            };
            let (progress, progressed) = mpsc::sync_channel(1);
            thread::scope(|scope| {
                // The receipt-only shared transport keeps the retirement gate
                // around signing + receipt POST only; the desktop adapter runs
                // the bulk artifact upload after the gate is released, which
                // is the timing boundary this scenario asserts.
                let upload = scope.spawn(|| {
                    let station_transport = context.transport().unwrap();
                    let receipt_transport = ReceiptSubmissionTransport(&station_transport);
                    let reporter = DesktopCapabilityReporter {
                        shared: LiveReceiptReporter {
                            transport: &receipt_transport,
                            envelope: &envelope,
                            signing_key_id: &context.signing_key_id,
                            signing_key: &context.signing_key,
                            gate: &gate,
                            revision: &revision,
                            revoked: &revoked,
                        },
                        transport: &station_transport,
                        context: &context,
                        envelope: &envelope,
                        control: &control,
                    };
                    reporter.submit(&receipt)
                });
                upload_entered
                    .recv_timeout(Duration::from_secs(15))
                    .unwrap();
                let renewal = scope.spawn(|| {
                    worker.renew().unwrap();
                    worker.transport().unwrap().pull("session", 0, 1).unwrap();
                    progress.send(()).unwrap();
                });
                let made_progress = progressed.recv_timeout(Duration::from_secs(2)).is_ok();
                release_upload.send(()).unwrap();
                renewal.join().unwrap();
                let result = upload.join().unwrap();
                assert!(
                    made_progress,
                    "artifact upload blocked the supervisor's renewal and polling"
                );
                assert_eq!(
                    result.is_err(),
                    fail,
                    "upload failures must reach the original outbox"
                );
            });
            http.join().unwrap();
            assert_eq!(worker.live_revision.load(Ordering::Acquire), 2);
            assert_eq!(transport.receipt.lock().unwrap().as_ref(), Some(&receipt));
            assert_eq!(transport.completed.load(Ordering::Acquire), !fail);
            assert_eq!(registry.read_tool_artifact(&local).unwrap(), original);
        }
    }

    fn test_lease(
        capability_session_id: &str,
        lease_id: &str,
        lease_revision: u64,
        expires_at_ms: i64,
    ) -> ClientCapabilityLease {
        ClientCapabilityLease {
            capability_session_id: capability_session_id.to_string(),
            lease_id: lease_id.to_string(),
            lease_revision,
            capability_set_hash: "capability-set".to_string(),
            device_signing_key_id: "signing-key".to_string(),
            platform: ClientPlatform::Desktop as i32,
            expires_at: Some(prost_types::Timestamp {
                seconds: expires_at_ms / 1_000,
                nanos: ((expires_at_ms % 1_000) * 1_000_000) as i32,
            }),
            ..ClientCapabilityLease::default()
        }
    }

    fn test_worker(station_peer_id: &str, lifecycle_generation: u64) -> ActiveWorker {
        ActiveWorker {
            context: WorkerContext {
                station_client: StationClient::testing_scoped(
                    station_peer_id,
                    lifecycle_generation,
                ),
                station_scope: StationRequestScope {
                    station_peer_id: station_peer_id.to_string(),
                    lifecycle_generation,
                },
                account_id: "account-1".to_string(),
                actor_ptid: "ptid:person:alice".to_string(),
                device_id: "device-1".to_string(),
                token: "token-1".to_string(),
                signing_key_id: "signing-key-1".to_string(),
                signing_key: ed25519_dalek::SigningKey::from_bytes(&[7; 32]),
                app: None,
            },
            lease: ClientCapabilityLease::default(),
            ledger: None,
            resources: None,
            executor: None,
            workspace_root: None,
            pull_cursor: 0,
            surface: ClientSurface::Desktop,
            paused: false,
            connector_projection_epoch: 1,
            mcp_projection_epoch: 1,
            plugin_projection_epoch: 1,
            execution: None,
            native_executions: HashMap::new(),
            lease_gate: Arc::new(Mutex::new(())),
            live_revision: Arc::new(AtomicU64::new(0)),
            live_revoked: Arc::new(AtomicBool::new(false)),
            live_expiry: Arc::new(AtomicI64::new(0)),
            computer_reconcile_at: Instant::now(),
        }
    }

    #[test]
    fn worker_identity_survives_same_station_route_change() {
        let worker = test_worker("station-a", 7);
        let candidate = test_worker("station-a", 7).context.clone();

        assert!(worker.same_identity(&candidate));
    }

    #[test]
    fn native_pipe_batch_validates_capacity_and_duplicates_before_launch() {
        let mut worker = test_worker("station-a", 7);
        let frame = |index| crate::model::agent::NativeRuntimePipeFrame {
            pipe_id: format!("pipe-{index}"),
            ..Default::default()
        };
        let error = worker
            .apply_native_pipes((0..9).map(frame).collect())
            .unwrap_err();
        assert_eq!(error, "NATIVE_DEVICE_PIPE_LIMIT_EXCEEDED");
        assert!(worker.native_executions.is_empty());
        let error = worker
            .apply_native_pipes(vec![frame(1), frame(1)])
            .unwrap_err();
        assert_eq!(error, "NATIVE_DEVICE_PIPE_ID_INVALID");
        assert!(worker.native_executions.is_empty());
        worker
            .apply_native_pipes(
                (0..8)
                    .map(|index| {
                        let mut frame = frame(index);
                        frame.stop_requested = true;
                        frame
                    })
                    .collect(),
            )
            .unwrap();
        assert!(worker.native_executions.is_empty());
    }

    #[test]
    fn worker_identity_rejects_changed_logical_station_scope() {
        let worker = test_worker("station-a", 7);
        let candidate = test_worker("station-b", 7).context.clone();
        let reselected = test_worker("station-a", 8).context.clone();

        assert!(!worker.same_identity(&candidate));
        assert!(!worker.same_identity(&reselected));
    }

    #[test]
    fn pull_cursor_never_advances_past_the_station_commit() {
        assert_eq!(advance_pull_cursor(6, 7, 9).unwrap(), 7);
        assert!(advance_pull_cursor(7, 7, 9).is_err());
        assert!(advance_pull_cursor(7, 11, 9).is_err());
        assert_eq!(finalize_pull_cursor(7, 0, false).unwrap(), 7);
        assert!(finalize_pull_cursor(7, 6, true).is_err());
    }

    #[test]
    fn retired_worker_stops_and_joins_its_owned_execution() {
        let mut worker = test_worker("station-a", 7);
        let control = Arc::new(client_capability_core::control::ExecutionControl::default());
        let running = control.clone();
        let revoked = worker.live_revoked.clone();
        let thread = thread::spawn(move || {
            while !running.cancelled.load(Ordering::Acquire) {
                thread::yield_now();
            }
            Err("stopped".to_string())
        });
        worker.execution = Some(WorkerExecution {
            envelope: ClientCapabilityRequest::default(),
            last_sequence: 1,
            control: control.clone(),
            thread,
        });
        drop(worker);
        assert!(revoked.load(Ordering::Acquire));
        assert!(control.cancelled.load(Ordering::Acquire));
    }

    #[test]
    fn replacement_retires_old_dispatch_before_publishing_live_authority() {
        let mut worker = test_worker("station-a", 7);
        let control = Arc::new(client_capability_core::control::ExecutionControl::default());
        let running = control.clone();
        let revoked = worker.live_revoked.clone();
        let revision = worker.live_revision.clone();
        let expiry = worker.live_expiry.clone();
        let gate = worker.lease_gate.clone();
        worker.pull_cursor = 9;
        let thread = thread::spawn(move || {
            while !running.cancelled.load(Ordering::Acquire) {
                thread::yield_now();
            }
            let _terminal = gate.lock().unwrap();
            assert!(revoked.load(Ordering::Acquire));
            assert_eq!(revision.load(Ordering::Acquire), 0);
            assert_eq!(expiry.load(Ordering::Acquire), 0);
            Ok(ConsumeOutcome {
                receipt: ClientCapabilityReceipt::default(),
                duplicate: false,
                side_effect_executed: false,
            })
        });
        worker.execution = Some(WorkerExecution {
            envelope: ClientCapabilityRequest::default(),
            last_sequence: 10,
            control: control.clone(),
            thread,
        });
        worker
            .replace_lease(test_lease("replacement", "new-lease", 4, 50_000))
            .unwrap();
        assert!(worker.execution.is_none());
        assert!(control.cancelled.load(Ordering::Acquire));
        assert_eq!(worker.live_revision.load(Ordering::Acquire), 4);
        assert_eq!(worker.live_expiry.load(Ordering::Acquire), 50_000);
        assert!(!worker.live_revoked.load(Ordering::Acquire));
        assert_eq!(worker.pull_cursor, 0);
        assert_eq!(worker.lease.capability_session_id, "replacement");
    }

    #[test]
    fn failed_terminal_retirement_cannot_publish_replacement_authority() {
        let mut worker = test_worker("station-a", 7);
        worker.execution = Some(WorkerExecution {
            envelope: ClientCapabilityRequest::default(),
            last_sequence: 10,
            control: Arc::new(client_capability_core::control::ExecutionControl::default()),
            thread: thread::spawn(|| Err("terminal recovery failed".into())),
        });
        assert!(worker
            .replace_lease(test_lease("replacement", "new-lease", 4, 50_000))
            .is_err());
        assert!(worker.live_revoked.load(Ordering::Acquire));
        assert_eq!(worker.live_revision.load(Ordering::Acquire), 0);
        assert_eq!(worker.live_expiry.load(Ordering::Acquire), 0);
        assert_ne!(worker.lease.capability_session_id, "replacement");
    }

    #[test]
    fn control_identity_ignores_changing_counters_but_rejects_other_fence() {
        let state = ClientCapabilityExecutionState {
            request_id: "request".into(),
            tool_call_id: "tool".into(),
            fencing_token: 7,
            dispatch_sequence: 8,
            payload_hash: "payload".into(),
            ..Default::default()
        };
        let mut latest = state.clone();
        latest.stdout_total_bytes = 140_001;
        assert!(same_execution_state(&state, &latest));
        latest.fencing_token += 1;
        assert!(!same_execution_state(&state, &latest));
    }

    #[test]
    fn worker_replacement_preserves_station_fenced_recovery() {
        assert!(requires_worker_replacement(STATION_TAKEOVER_REQUIRED));
        assert!(requires_worker_replacement(
            ACCEPTANCE_RECOVERY_RESTART_REQUIRED
        ));
        assert!(requires_worker_replacement(
            "Station rejected capability pull with command error 30001"
        ));
        assert!(!requires_worker_replacement(
            "pull Station client capability requests: request failed"
        ));
    }

    #[test]
    fn recovery_credential_interruption_restarts_only_that_worker() {
        let recovery_hook = ExecutorAcceptanceHook {
            scenario_handle: "scenario-1".to_string(),
            barrier: ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL.to_string(),
            family: CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
        };
        assert_eq!(
            classify_worker_execution_error(
                ACCEPTANCE_WORKER_INTERRUPTED.to_string(),
                Some(&recovery_hook),
            ),
            ACCEPTANCE_RECOVERY_RESTART_REQUIRED,
        );

        let in_place_hook = ExecutorAcceptanceHook {
            scenario_handle: "scenario-2".to_string(),
            barrier: ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT.to_string(),
            family: CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
        };
        assert_eq!(
            classify_worker_execution_error(
                ACCEPTANCE_WORKER_INTERRUPTED.to_string(),
                Some(&in_place_hook),
            ),
            ACCEPTANCE_WORKER_INTERRUPTED,
        );
    }

    #[test]
    fn local_capability_advertisement_exposes_only_implemented_replay_claims() {
        crate::application::extensibility::test_support::with_temp_storage_root(|| {
            let contracts = local_contracts(ClientSurface::Desktop, "ptid:person:test").unwrap();
            assert!(contracts.iter().all(|contract| {
                contract.supports_external_idempotency
                    == (cfg!(feature = "acceptance-webdriver")
                        && contract.capability_id == "clipboard.read")
            }));
            let capability_ids: Vec<&str> = contracts
                .iter()
                .map(|contract| contract.capability_id.as_str())
                .collect();
            for expected in [
                "filesystem.read",
                "filesystem.list",
                "filesystem.write",
                "filesystem.edit",
                "filesystem.glob",
                "filesystem.search",
                "filesystem.patch",
                "clipboard.read",
                "clipboard.write",
                "shell.execute",
                "shell.allowlist",
                "skill.resource.read",
            ] {
                assert!(
                    capability_ids.contains(&expected),
                    "Desktop must advertise {expected}; got {capability_ids:?}"
                );
            }
            let mut native_contracts = 0;
            for (available, expected_ids) in [
                (
                    crate::application::browser::host_is_available(),
                    &[
                        "browser.observe",
                        "browser.interact",
                        "browser.debug.observe",
                        "browser.debug.interact",
                    ][..],
                ),
                (
                    crate::application::computer_use::is_available(),
                    &["computer.observe", "computer.interact"][..],
                ),
            ] {
                for capability_id in expected_ids {
                    let matching: Vec<_> = contracts
                        .iter()
                        .filter(|contract| contract.capability_id == *capability_id)
                        .collect();
                    assert_eq!(
                        matching.len(),
                        usize::from(available),
                        "native availability must govern {capability_id}",
                    );
                    if let Some(contract) = matching.first() {
                        assert_eq!(
                            Some(contract.schema_version.clone()),
                            tools::builtin_capability_version(capability_id),
                            "{capability_id} must retain its original method version",
                        );
                        assert!(!contract.supports_external_idempotency);
                        native_contracts += 1;
                    }
                }
            }
            assert_eq!(contracts.len(), 12 + native_contracts);
        });
    }

    #[test]
    fn acceptance_hook_maps_only_reviewed_tool_and_operation_boundaries() {
        assert!(executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
        ));
        assert!(executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
            ACCEPTANCE_BARRIER_REVOKE_DISPATCH_RACE,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
        ));
        assert!(!executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
            "binding-delete-dispatch-race",
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
        ));
        assert!(executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
            ACCEPTANCE_BARRIER_CANCEL_BEFORE_CLEANUP,
            ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE,
        ));
        for barrier in [
            ACCEPTANCE_BARRIER_BUSINESS_LEASE_TERMINAL,
            ACCEPTANCE_BARRIER_DEADLINE_BEFORE_TERMINAL,
            ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL,
            ACCEPTANCE_BARRIER_STALE_FENCE_BEFORE_EVENT,
        ] {
            assert!(executor_acceptance_hook_matches(
                CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
                barrier,
                ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
            ));
        }
        assert!(executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::McpJ04,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
        ));
        assert!(executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::McpJ04,
            ACCEPTANCE_BARRIER_CANCEL_BEFORE_CLEANUP,
            ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE,
        ));
        for barrier in [
            ACCEPTANCE_BARRIER_BUSINESS_LEASE_TERMINAL,
            ACCEPTANCE_BARRIER_DEADLINE_BEFORE_TERMINAL,
            ACCEPTANCE_BARRIER_RECEIPT_RECOVERY_TERMINAL,
            ACCEPTANCE_BARRIER_STALE_FENCE_BEFORE_EVENT,
        ] {
            assert!(executor_acceptance_hook_matches(
                CapabilityAcceptanceScenarioFamily::McpJ04,
                barrier,
                ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
            ));
        }
        assert!(!executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::GovernedToolJ03,
            ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE,
            ACCEPTANCE_BARRIER_PREPARED_BEFORE_EFFECT,
        ));
        assert!(!executor_acceptance_hook_matches(
            CapabilityAcceptanceScenarioFamily::McpJ04,
            ACCEPTANCE_BARRIER_CANCEL_RESULT_RACE,
            ACCEPTANCE_BARRIER_APPLIED_BEFORE_RESULT,
        ));
    }

    #[test]
    fn desktop_surface_starts_automatically() {
        assert!(ClientSurface::Desktop.starts_automatically());
    }

    #[test]
    fn connector_projection_change_replaces_a_stale_capability_lease() {
        assert!(!connector_projection_changed(7, 7));
        assert!(connector_projection_changed(7, 8));
    }

    #[test]
    fn lease_pause_suppresses_pull_renew_and_expiry_replacement() {
        assert_eq!(
            lease_tick_decision(true, 1_000, 2_000),
            LeaseTickDecision::Paused
        );
        assert_eq!(
            lease_tick_decision(false, 1_000, 2_000),
            LeaseTickDecision::Expired
        );
        assert_eq!(
            lease_tick_decision(false, 61_000, 2_000),
            LeaseTickDecision::Renew
        );
        assert_eq!(
            lease_tick_decision(false, 62_001, 2_000),
            LeaseTickDecision::Pull
        );
    }

    #[test]
    fn lease_expired_control_has_a_real_lease_sized_receive_timeout() {
        assert_eq!(
            RequestedCapabilityNegativeControl::LeaseExpired.receive_timeout(),
            Duration::from_secs(6 * 60)
        );
        assert_eq!(
            RequestedCapabilityNegativeControl::LeasePause.receive_timeout(),
            NEGATIVE_CONTROL_TIMEOUT
        );
        assert!(RequestedCapabilityNegativeControl::LeaseExpired.requires_lease_lifecycle_control());
    }

    #[test]
    fn lease_expiry_control_waits_past_the_station_expiry_boundary() {
        assert!(!lease_expiry_control_ready(10_000, 10_249));
        assert!(lease_expiry_control_ready(10_000, 10_250));
    }

    #[test]
    fn lease_transition_exposes_only_hashed_authority_and_reset_cursor() {
        let source = test_lease("source-session", "source-lease", 9, 10_000);
        let current = test_lease("current-session", "current-lease", 1, 20_000);

        ensure_replacement_lease(&source, &current, 15_000).unwrap();
        let facts = lease_transition_facts(&source, &current, 0).unwrap();

        assert_eq!(
            facts.source_capability_session_id_hash,
            hash_identifier("source-session")
        );
        assert_eq!(
            facts.current_capability_session_id_hash,
            hash_identifier("current-session")
        );
        assert_ne!(
            facts.source_capability_session_id_hash,
            facts.current_capability_session_id_hash
        );
        assert_eq!(facts.source_expires_at_ms, 10_000);
        assert_eq!(facts.current_expires_at_ms, 20_000);
        assert_eq!(facts.current_lease_revision, 1);
        assert_eq!(facts.current_pull_cursor, 0);
    }

    #[test]
    fn replacement_lease_must_be_new_current_authority() {
        let source = test_lease("source-session", "source-lease", 9, 10_000);
        let same_session = test_lease("source-session", "current-lease", 1, 20_000);
        let stale = test_lease("current-session", "current-lease", 1, 15_000);

        assert!(ensure_replacement_lease(&source, &same_session, 15_000).is_err());
        assert!(ensure_replacement_lease(&source, &stale, 15_000).is_err());
    }

    #[test]
    fn registration_honors_first_run_default_root_for_grant_declaration() {
        // The root resolved by the first-run helper is fed verbatim into
        // ActiveWorker::register, which opens it as WorkspaceRoot, builds
        // workspace grants and declares them on the capability session.
        let dir = std::env::temp_dir().join(format!(
            "peers-registration-default-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let root = workspace_root_for_registration(
            "actor-default",
            "device-default",
            Some(dir.clone()),
        )
        .expect("existing default root is accepted");
        assert_eq!(root, dir);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
