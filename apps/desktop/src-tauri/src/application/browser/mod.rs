// Device-held browser sessions. One registry owns identity, observations and
// control leases for both native WebKit and CDP. macOS product sessions use the
// embedded native tab; explicit headless/CI consumers retain the CDP backend.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chromiumoxide::browser::{Browser, BrowserConfig};
use chromiumoxide::cdp::browser_protocol::input::{
    DispatchKeyEventParams, DispatchKeyEventType, DispatchMouseEventParams, DispatchMouseEventType,
    InsertTextParams, MouseButton,
};
use chromiumoxide::cdp::browser_protocol::emulation::{
    ClearDeviceMetricsOverrideParams, SetDeviceMetricsOverrideParams,
};
use chromiumoxide::cdp::browser_protocol::page::{
    CaptureScreenshotFormat, EventScreencastFrame, ScreencastFrameAckParams, StartScreencastFormat,
    StartScreencastParams, StopScreencastParams,
    GetNavigationHistoryParams, NavigateToHistoryEntryParams,
};
use chromiumoxide::page::ScreenshotParams;
use chromiumoxide::Page;
use futures_lite::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::infrastructure::storage;
use crate::application::embedded_browser::{NativeTab, PageState};

mod agent_tools;
mod agent_execution;
mod debug_tools;
mod creation;
static CREATION: creation::CreationAdmission = creation::CreationAdmission::new();
pub(crate) use agent_tools::AgentBrowserBridge;

/// Readiness-only proof: a managed browser host is actually launchable.
pub(crate) fn host_is_available() -> bool {
    host_info().available
}

/// Engine identifier reported to Station in browser-session truth rows.
pub(crate) fn host_engine() -> String {
    host_info().engine
}

pub(crate) const BROWSER_EVENT: &str = "peers-touch://browser-session-event";
pub(crate) const BROWSER_FRAME_EVENT: &str = "peers-touch://browser-frame-event";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HostInfo {
    available: bool,
    engine: String,
    version: String,
    path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TabMeta {
    pub(crate) tab_id: String,
    generation: u64,
    pub(crate) url: String,
    title: String,
    can_go_back: bool,
    can_go_forward: bool,
    page_error: Option<String>,
    crashed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrowserMeta {
    session_id: String,
    engine: String,
    status: String,
    lease: String,
    pub(crate) lease_version: u64,
    handoff_request_id: String,
    screenshot_required: bool,
    pub(crate) tabs: Vec<TabMeta>,
    started_at_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ElementInfo {
    #[serde(rename = "ref")]
    ref_id: String,
    tag: String,
    input_type: String,
    role: String,
    name: String,
    // Viewport coordinates of the element center; a human-takeover harness
    // (xdotool/VNC) needs them to drive the real window. Untrusted data.
    x: i64,
    y: i64,
    width: i64,
    height: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewportInfo {
    inner_width: i64,
    inner_height: i64,
    outer_width: i64,
    outer_height: i64,
    // Viewport origin on the physical screen (screenX/screenY already exclude
    // tab/address chrome).
    screen_x: i64,
    screen_y: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnapshotResult {
    tab: TabMeta,
    lease: String,
    text: String,
    viewport: ViewportInfo,
    elements: Vec<ElementInfo>,
}

#[derive(Debug)]
pub(crate) struct BrowserError {
    pub(crate) code: &'static str,
    pub(crate) message: String,
}

impl BrowserError {
    fn invalid(message: impl Into<String>) -> Self {
        Self {
            code: "BROWSER_INVALID_ARGUMENT",
            message: message.into(),
        }
    }
    fn unavailable(message: impl Into<String>) -> Self {
        Self {
            code: "BROWSER_HOST_UNAVAILABLE",
            message: message.into(),
        }
    }
    fn failed(message: impl Into<String>) -> Self {
        Self {
            code: "BROWSER_EXECUTION_FAILED",
            message: message.into(),
        }
    }
    fn stale() -> Self {
        Self {
            code: "BROWSER_SNAPSHOT_REF_STALE",
            message: "element ref belongs to an older observation; snapshot/observe again"
                .to_string(),
        }
    }
}

impl std::fmt::Display for BrowserError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

// Page::close consumes the page, so each tab keeps it behind a takeable lock.
// Tokio mutex because guards are held across CDP awaits (Send futures).
struct TabHandle {
    id: String,
    page: tokio::sync::Mutex<Option<Page>>,
    native: Option<NativeTab>,
    screencast: tokio::sync::Mutex<()>,
    generation: AtomicU64,
    url: Mutex<String>,
    title: Mutex<String>,
    history_availability: Mutex<(bool, bool)>,
    execution_uncertain: AtomicBool,
    page_failure: Mutex<(Option<String>, bool)>,
}

impl TabHandle {
    fn new(id: String, page: Page, url: String, title: String) -> Self {
        Self::with_generation(id, page, url, title, 1)
    }

    /// Relaunched browsers start at the session's next generation epoch so
    /// observation refs minted by the previous incarnation can never validate
    /// against the rebuilt tab even if their numeric generation collides.
    fn with_generation(
        id: String,
        page: Page,
        url: String,
        title: String,
        generation: u64,
    ) -> Self {
        Self {
            id,
            page: tokio::sync::Mutex::new(Some(page)),
            native: None,
            screencast: tokio::sync::Mutex::new(()),
            generation: AtomicU64::new(generation),
            url: Mutex::new(url),
            title: Mutex::new(title),
            history_availability: Mutex::new((false, false)),
            execution_uncertain: AtomicBool::new(false),
            page_failure: Mutex::new((None, false)),
        }
    }

    fn native(tab: NativeTab) -> Self {
        Self {
            id: tab.tab_id.clone(), native: Some(tab),
            page: tokio::sync::Mutex::new(None), screencast: tokio::sync::Mutex::new(()),
            generation: AtomicU64::new(1), url: Mutex::new("about:blank".into()),
            title: Mutex::new(String::new()), history_availability: Mutex::new((false, false)),
            execution_uncertain: AtomicBool::new(false),
            page_failure: Mutex::new((None, false)),
        }
    }

    fn meta(&self) -> TabMeta {
        let (can_go_back, can_go_forward) = *self.history_availability.lock().expect("tab history");
        let (page_error, crashed) = self.page_failure.lock().expect("tab failure").clone();
        TabMeta {
            tab_id: self.id.clone(),
            generation: self.generation.load(Ordering::Acquire),
            url: self.url.lock().expect("tab url").clone(),
            title: self.title.lock().expect("tab title").clone(),
            can_go_back,
            can_go_forward,
            page_error,
            crashed,
        }
    }

    fn set_location(&self, url: String, title: String) {
        *self.url.lock().expect("tab url") = url;
        *self.title.lock().expect("tab title") = title;
    }
}

pub(crate) struct SessionHandle {
    id: String,
    engine: String,
    // Tokio mutex: CDP calls (new_page, close) hold the browser across awaits.
    browser: tokio::sync::Mutex<Option<Browser>>,
    app: AppHandle,
    embedded: bool,
    closing: AtomicBool,
    tabs: Mutex<Vec<Arc<TabHandle>>>,
    started_at_ms: u64,
    data_dir: PathBuf,
    // Active screencast supervisors keyed by tab id; firing the sender stops
    // the frame stream for that tab.
    casts: Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
    // One complete browser transaction owns this lock, including post-action
    // observation, artifact storage and Station acknowledgement. Takeover
    // drains the admitted transaction before it becomes visible to the user.
    control: Arc<tokio::sync::Mutex<()>>,
    human_control: AtomicBool,
    agent_bound: AtomicBool,
    agent_transaction: AtomicBool,
    admission: Mutex<BrowserAdmission>,
    lease_version: AtomicU64,
    handoff_request_id: Mutex<String>,
    screenshot_required: AtomicBool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct BrowserBatchIdentity {
    scope: crate::application::station_runtime::client::StationRequestScope,
    device_id: String,
    conversation_id: String,
    turn_id: String,
    attempt_id: String,
    batch_id: String,
}

impl BrowserBatchIdentity {
    fn from_dispatch(scope: &crate::application::station_runtime::client::StationRequestScope,
        request: &crate::model::agent::v1::ClientCapabilityRequest,
    ) -> Result<Self, BrowserError> {
        if scope.station_peer_id.is_empty() || request.target_device_id.is_empty()
            || request.conversation_id.is_empty() || request.turn_id.is_empty()
            || request.attempt_id.is_empty() || request.tool_batch_id.is_empty()
            || request.execution_claim_id.is_empty() || request.fencing_token == 0 {
            return Err(BrowserError::invalid("browser admission requires the original signed dispatch"));
        }
        Ok(Self { scope: scope.clone(), device_id: request.target_device_id.clone(),
            conversation_id: request.conversation_id.clone(), turn_id: request.turn_id.clone(),
            attempt_id: request.attempt_id.clone(), batch_id: request.tool_batch_id.clone() })
    }
}

#[derive(Clone)]
struct PendingBrowserIntent {
    scope: crate::application::station_runtime::client::StationRequestScope,
    device_id: String,
    request: crate::model::agent::v1::RequestBrowserHandoffRequest,
    intent: Option<crate::model::agent::v1::BrowserHandoffIntent>,
    frozen_batch: Option<BrowserBatchIdentity>,
    human_confirmed: bool,
    control_request: Option<crate::model::agent::v1::UpdateBrowserSessionRequest>,
    applied_tab_generation: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct BrowserTransferIdentity {
    expected_version: u64,
    receipt_version: u64,
    request_id: String,
    tab_id: String,
    return_to_agent: bool,
}

#[derive(Default)]
struct BrowserAdmission {
    last_batch: Option<BrowserBatchIdentity>,
    pending: Option<PendingBrowserIntent>,
    transfer: Option<BrowserTransferIdentity>,
    confirmed: Option<ConfirmedBrowserControl>,
}

struct ConfirmedBrowserControl {
    scope: crate::application::station_runtime::client::StationRequestScope,
    device_id: String,
    request: crate::model::agent::v1::ConfirmBrowserHandoffControlRequest,
}

impl BrowserAdmission {
    fn validate_batch(&self, batch: &BrowserBatchIdentity) -> Result<(), BrowserError> {
        if self.transfer.is_some() {
            return Err(unconfirmed_browser_transfer());
        }
        if let Some(pending) = &self.pending {
            let waiting_boundary = pending.intent.as_ref().is_none_or(|intent|
                intent.state == crate::model::agent::v1::BrowserHandoffIntentState::Pending as i32);
            if !waiting_boundary || pending.frozen_batch.as_ref() != Some(batch) {
                return Err(BrowserError { code: "BROWSER_HANDOFF_PENDING",
                    message: "Only the original frozen batch may finish while browser handoff is pending.".into() });
            }
        }
        Ok(())
    }

    fn human_input_confirmed(&self) -> bool {
        self.transfer.is_none() && self.pending.as_ref().is_none_or(|pending| pending.human_confirmed)
    }

    fn begin_transfer(&mut self, transfer: BrowserTransferIdentity) -> Result<(), BrowserError> {
        if self.transfer.as_ref().is_some_and(|existing| existing != &transfer) {
            return Err(BrowserError::invalid("retry the exact unresolved browser transfer"));
        }
        self.transfer = Some(transfer);
        Ok(())
    }

    fn observe_intent(&mut self, session_id: &str,
        scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
        saved: &crate::model::agent::v1::BrowserSession, local_version: u64, human: bool,
    ) -> Result<(), BrowserError> {
        use crate::model::agent::v1::{browser_handoff_source, BrowserHandoffIntentState as State, BrowserSessionStatus};
        if saved.session_id != session_id || saved.device_id != device_id || saved.conversation_id.is_empty() {
            return Err(BrowserError::invalid("browser intent read changed its original host scope"));
        }
        let received = saved.intent.as_ref().or_else(|| self.pending.as_ref().and_then(|pending|
            saved.intent_receipts.iter().find(|intent| intent.intent_id == pending.request.intent_id)));
        let Some(intent) = received else {
            if self.pending.is_some() {
                return Err(BrowserError::invalid("pending browser intent has no durable readback"));
            }
            return Ok(());
        };
        if intent.intent_id.is_empty() || intent.revision == 0 || intent.canonical_session_id != session_id
            || intent.conversation_id != saved.conversation_id || intent.source.is_none() {
            return Err(BrowserError::invalid("browser intent read has no exact canonical identity"));
        }
        if self.pending.is_none() {
            if intent.state == State::Closed as i32 { return Ok(()); }
            self.pending = Some(PendingBrowserIntent {
                scope: scope.clone(), device_id: device_id.into(),
                request: crate::model::agent::v1::RequestBrowserHandoffRequest {
                    intent_id: intent.intent_id.clone(), conversation_id: intent.conversation_id.clone(),
                    session_id: intent.session_id.clone(), tab_id: intent.tab_id.clone(),
                    expected_lease_version: intent.expected_lease_version, expected_intent_generation: intent.generation,
                    expected_source: intent.source.clone(), ..Default::default()
                },
                intent: None, frozen_batch: None, human_confirmed: false, control_request: None,
                applied_tab_generation: None,
            });
        }
        let pending = self.pending.as_mut().expect("pending intent");
        if pending.scope != *scope || pending.device_id != device_id
            || pending.request.intent_id != intent.intent_id || pending.request.session_id != intent.session_id
            || pending.request.conversation_id != intent.conversation_id
            || pending.request.expected_intent_generation != intent.generation
            || pending.request.expected_source != intent.source
            || pending.request.expected_lease_version != intent.expected_lease_version
            || pending.intent.as_ref().is_some_and(|previous| intent.revision < previous.revision
                || (intent.revision == previous.revision && intent != previous)) {
            return Err(BrowserError::invalid("browser intent read changed or regressed its original request"));
        }
        if intent.state == State::Pending as i32 {
            if let Some(browser_handoff_source::Source::Active(active)) = intent.source.as_ref().and_then(|source| source.source.as_ref()) {
                // Only Station can bind a batch while the Provider is in flight.
                // Incoming members still require the original signed dispatch.
                if pending.intent.as_ref().is_some_and(|previous|
                    !previous.source_tool_batch_id.is_empty()
                    && previous.source_tool_batch_id != intent.source_tool_batch_id) {
                    return Err(BrowserError::invalid("Station changed the frozen browser boundary"));
                }
                pending.frozen_batch = (!intent.source_tool_batch_id.is_empty()).then(|| BrowserBatchIdentity {
                    scope: scope.clone(), device_id: device_id.into(),
                    conversation_id: intent.conversation_id.clone(),
                    turn_id: active.turn_id.clone(), attempt_id: active.attempt_id.clone(),
                    batch_id: intent.source_tool_batch_id.clone(),
                });
            }
        }
        if saved.status != BrowserSessionStatus::Active as i32 {
            pending.human_confirmed = false;
        }
        pending.intent = Some(intent.clone());
        if intent.state == State::Closed as i32 && saved.status == BrowserSessionStatus::Active as i32
            && !human && saved.lease == crate::model::agent::v1::BrowserControlLease::Agent as i32
            && saved.lease_version == local_version && self.transfer.is_none() {
            self.pending = None;
        }
        Ok(())
    }
}

fn unconfirmed_browser_transfer() -> BrowserError {
    BrowserError { code: "BROWSER_CONTROL_TRANSFER_UNCONFIRMED",
        message: "Browser control transfer is unconfirmed. Retry the original request before page input or Agent actions.".into() }
}

fn registry() -> &'static Mutex<HashMap<String, Arc<SessionHandle>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<SessionHandle>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Bare executable names resolved through `PATH` (Linux distributions and
/// manually linked installs).
const HOST_CANDIDATES: &[&str] = &[
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
    "chrome",
];

/// macOS app-bundle executable suffixes, relative to an Applications root.
/// GUI-launched Tauri apps inherit a minimal `PATH` that does not include
/// the bundle internals, so the standard `/Applications` locations must be
/// probed explicitly (this was the "No verified browser host" regression on
/// a normal Mac with Chrome installed).
#[cfg(target_os = "macos")]
const MAC_BUNDLE_BINARIES: &[&str] = &[
    "Google Chrome.app/Contents/MacOS/Google Chrome",
    "Chromium.app/Contents/MacOS/Chromium",
    "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "Brave Browser.app/Contents/MacOS/Brave Browser",
    "Arc.app/Contents/MacOS/Arc",
];

/// Standard absolute install locations that are not on the GUI `PATH`.
fn standard_install_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    #[cfg(target_os = "macos")]
    {
        let mut roots = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            roots.push(PathBuf::from(home).join("Applications"));
        }
        for root in roots {
            for bundle in MAC_BUNDLE_BINARIES {
                candidates.push(root.join(bundle));
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        candidates.extend([
            "/usr/bin/google-chrome-stable",
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/opt/google/chrome/chrome",
            "/snap/bin/chromium",
        ].map(PathBuf::from));
    }

    #[cfg(target_os = "windows")]
    {
        let mut roots = vec![
            PathBuf::from(r"C:\Program Files"),
            PathBuf::from(r"C:\Program Files (x86)"),
        ];
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            roots.push(PathBuf::from(local));
        }
        let suffixes = [
            r"Google\Chrome\Application\chrome.exe",
            r"Microsoft\Edge\Application\msedge.exe",
        ];
        for root in roots {
            for suffix in suffixes {
                candidates.push(root.join(suffix));
            }
        }
    }

    candidates
}

fn first_existing(paths: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    paths.into_iter().find(|path| path.is_file())
}

fn which_candidate_in(path_var: Option<&std::ffi::OsStr>, names: &[&str]) -> Option<PathBuf> {
    let path_var = path_var?;
    for dir in std::env::split_paths(path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Pure-ish resolver kept separate from environment access so the precedence
/// (explicit override → standard install locations → `PATH`) is unit-testable.
fn resolve_host_path_inputs(
    forced_bin: Option<&str>,
    path_var: Option<&std::ffi::OsStr>,
) -> Option<PathBuf> {
    if let Some(forced) = forced_bin.map(str::trim).filter(|value| !value.is_empty()) {
        let path = PathBuf::from(forced);
        if path.is_file() {
            return Some(path);
        }
    }
    if let Some(path) = first_existing(standard_install_candidates()) {
        return Some(path);
    }
    which_candidate_in(path_var, HOST_CANDIDATES)
}

fn resolve_host_path() -> Option<PathBuf> {
    let forced = std::env::var("PT_BROWSER_BIN").ok();
    let path_var = std::env::var_os("PATH");
    resolve_host_path_inputs(forced.as_deref(), path_var.as_deref())
}

/// Probe the managed browser host. Capability advertisement must use this
/// proof only; MCP/config presence is never readiness.
pub(crate) fn host_info() -> HostInfo {
    if use_embedded_backend() {
        return HostInfo { available: crate::application::embedded_browser::host_available(), engine: "webkit/embedded".into(),
            version: "system".into(), path: String::new() };
    }
    match resolve_host_path() {
        Some(path) => {
            let output = std::process::Command::new(&path).arg("--version").output();
            match output {
                Ok(std::process::Output { status, stdout, .. }) if status.success() => {
                    let line = String::from_utf8_lossy(&stdout).trim().to_string();
                    let mut parts = line.splitn(2, ' ');
                    let name = parts.next().unwrap_or("browser").to_lowercase();
                    let version = parts.next().unwrap_or("").to_string();
                    let engine = format!("{}/{}", name.replace(' ', "-"), version);
                    HostInfo {
                        available: true,
                        engine,
                        version,
                        path: path.to_string_lossy().into_owned(),
                    }
                }
                _ => HostInfo {
                    available: false,
                    engine: String::new(),
                    version: String::new(),
                    path: path.to_string_lossy().into_owned(),
                },
            }
        }
        None => HostInfo {
            available: false,
            engine: String::new(),
            version: String::new(),
            path: String::new(),
        },
    }
}

fn use_embedded_backend() -> bool {
    cfg!(target_os = "macos") && !default_headless()
}

/// Product default is a REAL local browser window the user can see and use
/// (the in-panel screencast is only the agent observation stream). Headless
/// is opt-in for CI/acceptance cells without a window server via
/// `PT_BROWSER_HEADLESS=1`.
fn default_headless() -> bool {
    headless_mode_from_env(std::env::var("PT_BROWSER_HEADLESS").ok().as_deref())
}

fn headless_mode_from_env(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1") | Some("true") | Some("yes"))
}

async fn launch_browser(data_dir: &Path, headless: bool) -> Result<Browser, BrowserError> {
    let host = resolve_host_path().ok_or_else(|| {
        BrowserError::unavailable("no managed Chromium/Chrome host found on this device")
    })?;
    // with_head selects a visible browser by default; the headless branch adds
    // `--headless=new` explicitly for CI cells. Arg keys are passed WITHOUT
    // leading dashes. In headless mode Chrome ignores runtime window resizing,
    // so launch at the fixed screencast surface size (the panel fits the frame
    // with object-contain). In the default headful mode open a normal desktop
    // window the user can see and operate directly.
    let (window_width, window_height) = if headless {
        (SURFACE_WIDTH, SURFACE_HEIGHT)
    } else {
        (DESKTOP_WINDOW_WIDTH, DESKTOP_WINDOW_HEIGHT)
    };
    let mut builder = BrowserConfig::builder()
        .chrome_executable(host)
        .user_data_dir(data_dir)
        .no_sandbox()
        .with_head()
        .viewport(None)
        .window_size(window_width, window_height)
        .args([
            "no-first-run",
            "no-default-browser-check",
            "disable-background-networking",
        ])
        .arg(("password-store", "basic"))
        .arg(("disable-features", "Translate,MediaRouter"))
        .disable_default_args();
    if headless {
        // headless=new renders the full browser pipeline off-screen: no OS
        // window is ever mapped, while CDP screenshots/input stay identical.
        builder = builder.arg(("headless", "new")).arg("disable-gpu");
    } else {
        // A real local window: start with a normal tab and let the window be
        // raised/visible; the isolated profile keeps the user's main Chrome
        // session untouched.
        builder = builder.arg("new-window");
    }
    let config = builder
        .build()
        .map_err(|error| BrowserError::failed(format!("build browser config: {error}")))?;
    let (browser, mut handler) = Browser::launch(config)
        .await
        .map_err(|error| BrowserError::failed(format!("launch browser host: {error}")))?;
    // Drive the CDP connection in the background for the session lifetime.
    tauri::async_runtime::spawn(async move { while handler.next().await.is_some() {} });
    Ok(browser)
}

pub(crate) async fn create_session(
    app: AppHandle,
    session_id: String,
) -> Result<BrowserMeta, BrowserError> {
    // Serialize creation through insertion, including native callbacks. A
    // duplicate id must never replace a live host and strand its data store.
    let _creation = CREATION.enter().await?;
    if registry().lock().expect("browser registry").contains_key(&session_id) {
        return Err(BrowserError::invalid("browser session already exists"));
    }
    let info = host_info();
    if !info.available {
        return Err(BrowserError::unavailable(
            "no verified managed browser host; browser capability stays unadvertised",
        ));
    }
    // The browser profile is device application data, never the workspace:
    // page credentials/cookies must not land in task evidence.
    let data_dir = browser_data_dir(&session_id)?;
    let embedded = use_embedded_backend();
    let mut pending_native = None;
    let (browser, initial) = if embedded {
        let pending = NativeTab::create(app.clone(), session_id.clone(), format!("tab-{}", ulid::Ulid::new()))
            .await.map_err(BrowserError::failed)?;
        let initial = TabHandle::native(pending.tab.clone());
        pending_native = Some(pending);
        (None, initial)
    } else {
        let browser = launch_browser(&data_dir, default_headless()).await?;
        let page = browser.new_page("about:blank").await
            .map_err(|error| BrowserError::failed(format!("open initial tab: {error}")))?;
        let tab = TabHandle::new(page.target_id().inner().to_string(), page, "about:blank".into(), String::new());
        (Some(browser), tab)
    };
    let handle = Arc::new(SessionHandle {
        id: session_id.clone(),
        engine: info.engine,
        browser: tokio::sync::Mutex::new(browser), app: app.clone(), embedded, closing: AtomicBool::new(false),
        tabs: Mutex::new(vec![Arc::new(initial)]),
        started_at_ms: now_ms(),
        data_dir,
        casts: Mutex::new(HashMap::new()),
        control: Arc::new(tokio::sync::Mutex::new(())),
        human_control: AtomicBool::new(false),
        agent_bound: AtomicBool::new(false),
        agent_transaction: AtomicBool::new(false),
        admission: Mutex::new(BrowserAdmission::default()),
        lease_version: AtomicU64::new(0),
        handoff_request_id: Mutex::new(String::new()),
        screenshot_required: AtomicBool::new(false),
    });
    registry()
        .lock()
        .expect("browser registry")
        .insert(session_id.clone(), Arc::clone(&handle));
    if let Some(pending) = pending_native { pending.commit(); }
    emit_meta(&app, &handle);
    Ok(handle.meta())
}

fn browser_data_dir(session_id: &str) -> Result<PathBuf, BrowserError> {
    let id = session_id.strip_prefix("brows-").ok_or_else(|| BrowserError::invalid("invalid browser session id"))?;
    ulid::Ulid::from_string(id).map_err(|_| BrowserError::invalid("invalid browser session id"))?;
    let root = storage::application_data_root()
        .map_err(|error| BrowserError::failed(format!("resolve application data dir: {error}")))?;
    let dir = root.join("browser-sessions").join(session_id);
    std::fs::create_dir_all(&dir)
        .map_err(|error| BrowserError::failed(format!("create browser profile dir: {error}")))?;
    Ok(dir)
}

impl SessionHandle {
    fn meta(&self) -> BrowserMeta {
        BrowserMeta {
            session_id: self.id.clone(),
            engine: self.engine.clone(),
            status: if self.closing.load(Ordering::Acquire) { "unknown" } else { "active" }.to_string(),
            lease: if self.human_control.load(Ordering::Acquire) { "human" } else { "agent" }.to_string(),
            lease_version: self.lease_version.load(Ordering::Acquire),
            handoff_request_id: self.handoff_request_id.lock().expect("browser handoff").clone(),
            screenshot_required: self.screenshot_required.load(Ordering::Acquire),
            tabs: self
                .tabs
                .lock()
                .expect("browser tabs")
                .iter()
                .map(|tab| tab.meta())
                .collect(),
            started_at_ms: self.started_at_ms,
        }
    }

    fn tab(&self, tab_id: &str) -> Result<Arc<TabHandle>, BrowserError> {
        if self.closing.load(Ordering::Acquire) {
            return Err(BrowserError::failed("browser session is closing; retry removal"));
        }
        self.tabs
            .lock()
            .expect("browser tabs")
            .iter()
            .find(|tab| tab.id == tab_id)
            .cloned()
            .ok_or_else(|| BrowserError::invalid("browser tab not found"))
    }

    async fn close(&self) -> Result<(), BrowserError> {
        // Stop every screencast supervisor before closing the browser.
        let senders: Vec<_> = self
            .casts
            .lock()
            .expect("browser casts")
            .drain()
            .map(|(_, sender)| sender)
            .collect();
        for sender in senders {
            let _ = sender.send(());
        }
        let tabs = self.tabs.lock().expect("browser tabs").clone();
        let mut failure = None;
        for tab in tabs {
            if let Some(native) = &tab.native {
                if let Err(error) = native.close().await { failure = Some(BrowserError::failed(error)); }
            }
        }
        if let Some(mut browser) = self.browser.lock().await.take() {
            let _ = browser.close().await;
        }
        if let Some(error) = failure { return Err(error); }
        match std::fs::remove_dir_all(&self.data_dir) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(BrowserError::failed(format!("remove browser data: {error}"))),
        }
    }
}

fn session_handle(session_id: &str) -> Result<Arc<SessionHandle>, BrowserError> {
    registry().lock().expect("browser registry").get(session_id).cloned()
        .ok_or_else(|| BrowserError::invalid("browser session not found"))
}

pub(crate) async fn acquire_agent_control(
    session_id: &str, expected_version: u64, mutation: bool,
) -> Result<AgentControlGuard, BrowserError> {
    let session = session_handle(session_id)?;
    acquire_agent_session_control(session, expected_version, mutation, None).await
}

pub(crate) async fn acquire_dispatched_agent_control(
    session_id: &str,
    scope: &crate::application::station_runtime::client::StationRequestScope,
    request: &crate::model::agent::v1::ClientCapabilityRequest, mutation: bool,
) -> Result<AgentControlGuard, BrowserError> {
    let session = session_handle(session_id)?;
    let batch = BrowserBatchIdentity::from_dispatch(scope, request)?;
    acquire_agent_session_control(session, request.browser_lease_version, mutation, Some(batch)).await
}

async fn acquire_agent_session_control(session: Arc<SessionHandle>, expected_version: u64,
    mutation: bool, batch: Option<BrowserBatchIdentity>,
) -> Result<AgentControlGuard, BrowserError> {
    // Reject pending successors before waiting; revalidate after the original
    // transaction drains so a concurrent request cannot slip into the page.
    validate_browser_admission(&session, batch.as_ref())?;
    let guard = Arc::clone(&session.control).lock_owned().await;
    let mut admission = session.admission.lock().expect("browser admission");
    match batch.as_ref() {
        Some(batch) => admission.validate_batch(batch)?,
        None if admission.pending.is_some() => return Err(BrowserError { code: "BROWSER_HANDOFF_PENDING",
            message: "Browser handoff is pending; direct page actions have no frozen batch authority.".into() }),
        None if admission.transfer.is_some() => return Err(unconfirmed_browser_transfer()),
        None => {}
    }
    validate_agent_control(
        session.human_control.load(Ordering::Acquire),
        session.lease_version.load(Ordering::Acquire), expected_version,
        session.screenshot_required.load(Ordering::Acquire), mutation,
    )?;
    if let Some(batch) = batch {
        admission.last_batch = Some(batch);
    }
    session.agent_bound.store(true, Ordering::Release);
    session.agent_transaction.store(true, Ordering::Release);
    drop(admission);
    Ok(AgentControlGuard { session, _guard: guard })
}

fn validate_browser_admission(session: &SessionHandle, batch: Option<&BrowserBatchIdentity>) -> Result<(), BrowserError> {
    let admission = session.admission.lock().expect("browser admission");
    match batch {
        Some(batch) => admission.validate_batch(batch),
        None if admission.pending.is_some() => Err(BrowserError { code: "BROWSER_HANDOFF_PENDING",
            message: "Browser handoff is pending; direct page actions have no frozen batch authority.".into() }),
        None if admission.transfer.is_some() => Err(unconfirmed_browser_transfer()),
        None => Ok(()),
    }
}

pub(crate) struct AgentControlGuard {
    session: Arc<SessionHandle>,
    _guard: tokio::sync::OwnedMutexGuard<()>,
}
impl Drop for AgentControlGuard {
    fn drop(&mut self) { self.session.agent_transaction.store(false, Ordering::Release); }
}

fn validate_agent_control(human: bool, version: u64, expected: u64, needs_image: bool, mutation: bool) -> Result<(), BrowserError> {
    if human {
        return Err(BrowserError { code: "BROWSER_HUMAN_TAKEOVER_HELD",
            message: "The user controls this task browser; wait for its explicit return.".to_string() });
    }
    if version != expected {
        return Err(BrowserError { code: "BROWSER_CONTROL_LEASE_STALE",
            message: "This command belongs to an older browser control lease; observe the returned page again.".to_string() });
    }
    if mutation && needs_image {
        return Err(BrowserError { code: "BROWSER_FRESH_SCREENSHOT_REQUIRED",
            message: "Capture a new screenshot of the returned tab before any page action.".to_string() });
    }
    Ok(())
}

pub(crate) async fn acquire_human_control(session_id: &str) -> Result<tokio::sync::OwnedMutexGuard<()>, BrowserError> {
    let session = session_handle(session_id)?;
    require_confirmed_human_control(&session)?;
    let guard = Arc::clone(&session.control).lock_owned().await;
    require_confirmed_human_control(&session)?;
    if session.agent_bound.load(Ordering::Acquire) && !session.human_control.load(Ordering::Acquire) {
        return Err(BrowserError::invalid("Agent controls this browser; take control before entering page input"));
    }
    Ok(guard)
}

fn require_confirmed_human_control(session: &SessionHandle) -> Result<(), BrowserError> {
    if !session.admission.lock().expect("browser admission").human_input_confirmed() {
        return Err(unconfirmed_browser_transfer());
    }
    Ok(())
}

pub(crate) async fn acquire_lifecycle_control(session_id: &str) -> Result<tokio::sync::OwnedMutexGuard<()>, BrowserError> {
    let session = session_handle(session_id)?;
    Ok(Arc::clone(&session.control).lock_owned().await)
}

pub(crate) fn acknowledge_fresh_screenshot(session_id: &str) -> Result<(), BrowserError> {
    session_handle(session_id)?.screenshot_required.store(false, Ordering::Release);
    Ok(())
}

/// Called before submitting the original signed request. This is a local
/// admission observation; Station still owns acceptance, generation and Q.
pub(crate) fn record_handoff_request(
    scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
    request: &crate::model::agent::v1::RequestBrowserHandoffRequest,
) -> Result<(), BrowserError> {
    let session = session_handle(&request.session_id)?;
    session.tab(&request.tab_id)?;
    let mut parts = request.intent_id.split(':');
    if parts.next() != Some("bhi") || parts.next() != Some(request.expected_intent_generation.to_string().as_str())
        || parts.next().is_none_or(|nonce| nonce.len() != 32 || !nonce.bytes().all(|byte|
            byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)))
        || parts.next().is_some() || request.expected_source.as_ref().is_none_or(|source| source.source.is_none())
        || request.conversation_id.is_empty() || device_id.is_empty() || scope.station_peer_id.is_empty() {
        return Err(BrowserError::invalid("exact typed browser handoff request is required"));
    }
    let mut canonical = request.clone();
    canonical.command_proof = None;
    canonical.capability_session_id.clear();
    let mut admission = session.admission.lock().expect("browser admission");
    if let Some(pending) = &admission.pending {
        if pending.scope != *scope || pending.device_id != device_id || pending.request != canonical {
            return Err(BrowserError::invalid("another browser handoff request is unresolved"));
        }
        return Ok(());
    }
    if session.lease_version.load(Ordering::Acquire) != request.expected_lease_version
        || session.human_control.load(Ordering::Acquire) || admission.transfer.is_some() {
        return Err(BrowserError::invalid("browser request belongs to a different control lease"));
    }
    admission.pending = Some(PendingBrowserIntent { scope: scope.clone(), device_id: device_id.into(),
        request: canonical, intent: None, frozen_batch: None, human_confirmed: false, control_request: None,
        applied_tab_generation: None });
    Ok(())
}

/// The caller supplies an authenticated current-source Station read. A missing
/// or regressed intent cannot clear pending; unknown hosts never regain input.
pub(crate) fn observe_handoff_session(
    scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
    saved: &crate::model::agent::v1::BrowserSession,
) -> Result<(), BrowserError> {
    let session = session_handle(&saved.session_id)?;
    let result = session.admission.lock().expect("browser admission").observe_intent(
        &session.id, scope, device_id, saved, session.lease_version.load(Ordering::Acquire),
        session.human_control.load(Ordering::Acquire));
    result
}

/// Binds the original control expectation to its actual local target, including
/// replacements. It publishes no lease and does not wait for page/network work.
pub(crate) fn prepare_handoff_control(
    scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
    request: &crate::model::agent::v1::UpdateBrowserSessionRequest,
) -> Result<(), BrowserError> {
    let source = session_handle(&request.session_id)?;
    let mut pending = {
        let admission = source.admission.lock().expect("browser admission");
        admission.pending.clone().ok_or_else(|| BrowserError::invalid("browser has no original pending intent"))?
    };
    let intent = pending.intent.as_ref().ok_or_else(|| BrowserError::invalid("Station has not accepted this browser intent"))?;
    if pending.scope != *scope || pending.device_id != device_id
        || request.handoff_intent_id != intent.intent_id || request.expected_intent_revision != intent.revision
        || &request.handoff_request_id != if intent.question_tool_call_id.is_empty() { &intent.intent_id } else { &intent.question_tool_call_id }
        || !matches!(request.control_action.as_str(), "takeover" | "replace" | "return") {
        return Err(BrowserError::invalid("browser control changed its original intent expectation"));
    }
    let target_id = if request.control_action == "replace" { &request.replacement_session_id } else { &request.session_id };
    let target = session_handle(target_id)?;
    target.tab(&request.tab_id)?;
    let expected = if request.control_action == "replace" { request.replacement_expected_lease_version } else { request.expected_lease_version };
    let mut admission = target.admission.lock().expect("browser admission");
    if target.lease_version.load(Ordering::Acquire) != expected && admission.transfer.is_none()
        || admission.pending.as_ref().is_some_and(|existing| existing.request != pending.request
            || existing.scope != pending.scope || existing.device_id != pending.device_id)
        || admission.last_batch.as_ref().is_some_and(|batch|
            batch.scope != *scope || batch.device_id != device_id || batch.conversation_id != pending.request.conversation_id) {
        return Err(BrowserError::invalid("browser control target is held by another source or lease"));
    }
    if target_id != &request.session_id { pending.frozen_batch = None; }
    pending.control_request = Some(request.clone());
    admission.pending = Some(pending);
    Ok(())
}

fn validate_intent_control_receipt(pending: &PendingBrowserIntent,
    saved: &crate::model::agent::v1::BrowserSession,
) -> Result<(), BrowserError> {
    use crate::model::agent::v1::{BrowserHandoffIntentState as State, BrowserHandoffDecisionOwner as Owner};
    let request = pending.control_request.as_ref().ok_or_else(|| BrowserError::invalid("missing browser control expectation"))?;
    let intent = saved.intent.as_ref().ok_or_else(|| BrowserError::invalid("control receipt has no original browser intent"))?;
    let expected_revision = request.expected_intent_revision.checked_add(1)
        .ok_or_else(|| BrowserError::invalid("browser intent revision exhausted"))?;
    let expected_version = request.expected_lease_version.max(if request.control_action == "replace" {
        request.replacement_expected_lease_version
    } else { request.expected_lease_version }).checked_add(1).ok_or_else(|| BrowserError::invalid("browser lease version exhausted"))?;
    let original = pending.intent.as_ref().ok_or_else(|| BrowserError::invalid("browser intent is unaccepted"))?;
    let expected_state = if request.control_action == "return" { State::ReturnConfirmationPending } else { State::Human };
    if saved.device_id != pending.device_id || saved.conversation_id != pending.request.conversation_id
        || saved.lease_version != expected_version || intent.intent_id != pending.request.intent_id
        || intent.session_id != pending.request.session_id || intent.canonical_session_id != saved.session_id
        || intent.revision != expected_revision || intent.decision_owner == Owner::Unspecified as i32
        || intent.decision_owner != original.decision_owner || intent.source != original.source
        || intent.question_tool_call_id != original.question_tool_call_id || intent.approval_id != original.approval_id
        || intent.tab_id != request.tab_id || intent.state != expected_state as i32
        || saved.handoff.as_ref().is_none_or(|handoff| handoff.intent_id != intent.intent_id
            || handoff.intent_revision != intent.revision || handoff.decision_owner != intent.decision_owner)
        || !saved.tabs.iter().any(|tab| tab.tab_id == intent.tab_id && (request.control_action != "return"
            || tab.generation == intent.tab_generation)) {
        return Err(BrowserError::invalid("Station control receipt changed its original intent identity"));
    }
    Ok(())
}

/// Confirmation remains in the original worker critical section. Failure or
/// cancellation retains pending and retries only this exact confirmation.
pub(crate) async fn confirm_handoff_control<F, Fut>(
    scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
    request: &crate::model::agent::v1::ConfirmBrowserHandoffControlRequest, confirm: F,
) -> Result<BrowserMeta, BrowserError>
where F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<crate::model::agent::v1::ConfirmBrowserHandoffControlResponse, BrowserError>>,
{
    let session = session_handle(&request.session_id)?;
    {
        let mut admission = session.admission.lock().expect("browser admission");
        validate_confirmation_request(&admission, scope, device_id, request)?;
        let transfer = admission.transfer.clone().unwrap_or(BrowserTransferIdentity {
            expected_version: request.lease_version, receipt_version: request.lease_version,
            request_id: request.handoff_request_id.clone(), tab_id: request.tab_id.clone(),
            return_to_agent: request.action == "return",
        });
        admission.begin_transfer(transfer)?;
    }
    let _guard = Arc::clone(&session.control).lock_owned().await;
    {
        let admission = session.admission.lock().expect("browser admission");
        validate_confirmation_request(&admission, scope, device_id, request)?;
    }
    if session.lease_version.load(Ordering::Acquire) != request.lease_version
        || session.tab(&request.tab_id)?.generation.load(Ordering::Acquire) != request.tab_generation {
        return Err(BrowserError::invalid("native control or observation changed before confirmation"));
    }
    let saved = confirm().await?;
    validate_confirmation_response(request, device_id, &saved)?;
    let mut admission = session.admission.lock().expect("browser admission");
    validate_confirmation_request(&admission, scope, device_id, request)?;
    if let Some(pending) = admission.pending.as_mut() {
        validate_confirmed_intent_identity(pending, saved.intent.as_ref().expect("validated intent"))?;
        pending.intent = saved.intent.clone();
        pending.human_confirmed = request.action != "return";
        if saved.intent.as_ref().is_some_and(|intent| intent.state == crate::model::agent::v1::BrowserHandoffIntentState::Closed as i32) {
            admission.pending = None;
        }
    }
    let mut canonical = request.clone();
    canonical.command_proof = None;
    canonical.capability_session_id.clear();
    admission.confirmed = Some(ConfirmedBrowserControl { scope: scope.clone(), device_id: device_id.into(), request: canonical });
    admission.transfer = None;
    drop(admission);
    emit_meta(&session.app, &session);
    Ok(session.meta())
}

fn validate_confirmed_intent_identity(pending: &PendingBrowserIntent,
    confirmed: &crate::model::agent::v1::BrowserHandoffIntent,
) -> Result<(), BrowserError> {
    let original = pending.intent.as_ref().ok_or_else(|| BrowserError::invalid("browser intent is unaccepted"))?;
    let mut identity = confirmed.clone();
    identity.revision = original.revision;
    identity.state = original.state;
    identity.closed_at = original.closed_at.clone();
    identity.reason = original.reason.clone();
    identity.confirmed_lease_version = original.confirmed_lease_version;
    identity.tab_generation = original.tab_generation;
    if &identity != original {
        return Err(BrowserError::invalid("confirmation changed the original browser intent provenance"));
    }
    Ok(())
}

fn validate_confirmation_request(admission: &BrowserAdmission,
    scope: &crate::application::station_runtime::client::StationRequestScope, device_id: &str,
    request: &crate::model::agent::v1::ConfirmBrowserHandoffControlRequest,
) -> Result<(), BrowserError> {
    let mut canonical = request.clone();
    canonical.command_proof = None;
    canonical.capability_session_id.clear();
    if admission.confirmed.as_ref().is_some_and(|confirmed| confirmed.request == canonical) {
        if admission.confirmed.as_ref().is_some_and(|confirmed| confirmed.scope != *scope || confirmed.device_id != device_id)
            || admission.pending.as_ref().is_some_and(|pending| pending.request.intent_id != request.intent_id) {
            return Err(BrowserError::invalid("confirmed browser changed its host scope"));
        }
        return Ok(());
    }
    let pending = admission.pending.as_ref().ok_or_else(|| BrowserError::invalid("browser has no applied pending control"))?;
    let intent = pending.intent.as_ref().ok_or_else(|| BrowserError::invalid("browser intent is unaccepted"))?;
    let control = pending.control_request.as_ref().ok_or_else(|| BrowserError::invalid("browser control is unprepared"))?;
    if pending.scope != *scope || pending.device_id != device_id || admission.transfer.is_none()
        || request.intent_id != intent.intent_id || request.expected_intent_revision != intent.revision
        || request.session_id != intent.canonical_session_id || request.source_session_id != control.session_id
        || request.conversation_id != intent.conversation_id || request.tab_id != intent.tab_id
        || request.decision_owner != intent.decision_owner || request.handoff_request_id != control.handoff_request_id
        || request.action != control.control_action || Some(request.tab_generation) != pending.applied_tab_generation
        || request.lease_version != admission.transfer.as_ref().expect("transfer").receipt_version {
        return Err(BrowserError::invalid("confirmation changed the exact applied browser control"));
    }
    Ok(())
}

fn validate_confirmation_response(request: &crate::model::agent::v1::ConfirmBrowserHandoffControlRequest,
    device_id: &str, saved: &crate::model::agent::v1::ConfirmBrowserHandoffControlResponse,
) -> Result<(), BrowserError> {
    use crate::model::agent::v1::{BrowserHandoffIntentState as State, BrowserHandoffDecisionOwner as Owner, BrowserControlLease, BrowserSessionStatus};
    let session = saved.session.as_ref().ok_or_else(|| BrowserError::invalid("confirmation omitted browser session"))?;
    let intent = saved.intent.as_ref().ok_or_else(|| BrowserError::invalid("confirmation omitted browser intent"))?;
    if !matches!(request.action.as_str(), "takeover" | "replace" | "return") || request.decision_owner == Owner::Unspecified as i32 {
        return Err(BrowserError::invalid("confirmation has no explicit control action and decision owner"));
    }
    let state = if request.action == "return" {
        if request.decision_owner == Owner::RetainedBrowser as i32 { State::Closed } else { State::ReturnedButUndecided }
    } else { State::Human };
    if session.session_id != request.session_id || session.device_id != device_id
        || session.conversation_id != request.conversation_id || session.status != BrowserSessionStatus::Active as i32
        || session.lease_version != request.lease_version || session.lease != if request.action == "return" {
            BrowserControlLease::Agent as i32
        } else { BrowserControlLease::Human as i32 }
        || intent.intent_id != request.intent_id || intent.canonical_session_id != request.session_id
        || intent.conversation_id != request.conversation_id || intent.tab_id != request.tab_id
        || intent.revision != request.expected_intent_revision.checked_add(1).ok_or_else(|| BrowserError::invalid("intent revision exhausted"))?
        || intent.confirmed_lease_version != request.lease_version || intent.tab_generation != request.tab_generation
        || intent.decision_owner != request.decision_owner || intent.state != state as i32
        || !session.tabs.iter().any(|tab| tab.tab_id == request.tab_id && tab.generation == request.tab_generation)
        || if state == State::Closed { !session.intent_receipts.iter().any(|receipt| receipt == intent) }
            else { session.intent.as_ref() != Some(intent) } {
        return Err(BrowserError::invalid("Station confirmation changed its exact applied control receipt"));
    }
    Ok(())
}

/// Authenticated Station RPC runs while the worker lock is held. An uncertain
/// transfer blocks input and Agent admission without granting a new human
/// lease. Exact retries reconcile through the original Station CAS.
pub(crate) async fn transfer_control<F, Fut>(
    app: AppHandle, session_id: &str, expected_version: u64, request_id: &str,
    receipt_version: u64, expected_tab_id: &str, return_to_agent: bool, commit: F,
) -> Result<BrowserMeta, BrowserError>
where F: FnOnce(Vec<crate::model::agent::v1::BrowserTab>) -> Fut,
      Fut: std::future::Future<Output = Result<crate::model::agent::v1::BrowserSession, BrowserError>>,
{
    let session = session_handle(session_id)?;
    let current_version = session.lease_version.load(Ordering::Acquire);
    let current_request = session.handoff_request_id.lock().expect("browser handoff").clone();
    if current_version != expected_version && !(current_version == receipt_version &&
        current_request == request_id) {
        return Err(BrowserError::invalid("browser control lease changed; reload the original task"));
    }
    {
        let mut admission = session.admission.lock().expect("browser admission");
        if let Some(pending) = &admission.pending {
            let request = pending.control_request.as_ref().ok_or_else(||
                BrowserError::invalid("prepare the exact intent control request before transferring"))?;
            let expected = if request.control_action == "replace" {
                request.replacement_expected_lease_version
            } else { request.expected_lease_version };
            if request.handoff_request_id != request_id || request.tab_id != expected_tab_id
                || expected != expected_version || (request.control_action == "return") != return_to_agent {
                return Err(BrowserError::invalid("browser transfer does not match its pending intent"));
            }
        }
        admission.begin_transfer(BrowserTransferIdentity { expected_version, receipt_version,
            request_id: request_id.into(), tab_id: expected_tab_id.into(), return_to_agent })?;
    }
    // Published before the long mutex and retained if this future is dropped.
    let _guard = Arc::clone(&session.control).lock_owned().await;
    let current_version = session.lease_version.load(Ordering::Acquire);
    if current_version != expected_version && current_version != receipt_version {
        return Err(BrowserError::invalid("browser control lease changed while waiting"));
    }
    *session.handoff_request_id.lock().expect("browser handoff") = request_id.to_string();
    let tabs = session.tabs.lock().expect("browser tabs").clone();
    for tab in &tabs {
        refresh_location(tab).await?;
    }
    if return_to_agent && !session.screenshot_required.swap(true, Ordering::AcqRel) {
        for tab in &tabs {
            bump_generation(Some(&app), &session, tab).await?;
        }
    }
    let report = tabs.iter().map(|tab| {
        let meta = tab.meta();
        crate::model::agent::v1::BrowserTab { tab_id: meta.tab_id, generation: meta.generation,
            url: meta.url, title: meta.title }
    }).collect();
    let saved = commit(report).await?;
    validate_control_receipt(&saved, session_id, request_id, expected_tab_id, receipt_version, return_to_agent)?;
    {
        let mut admission = session.admission.lock().expect("browser admission");
        if let Some(pending) = admission.pending.as_mut() {
            validate_intent_control_receipt(pending, &saved)?;
            pending.intent = saved.intent.clone();
            pending.applied_tab_generation = saved.tabs.iter().find(|tab| tab.tab_id == expected_tab_id).map(|tab| tab.generation);
            pending.human_confirmed = false;
        } else {
            admission.transfer = None;
        }
    }
    session.lease_version.store(saved.lease_version, Ordering::Release);
    session.human_control.store(saved.lease != crate::model::agent::v1::BrowserControlLease::Agent as i32, Ordering::Release);
    if !return_to_agent {
        session.screenshot_required.store(false, Ordering::Release);
    }
    emit_meta(&app, &session);
    Ok(session.meta())
}

fn validate_control_receipt(saved: &crate::model::agent::v1::BrowserSession, session_id: &str,
    request_id: &str, tab_id: &str, version: u64, return_to_agent: bool) -> Result<(), BrowserError>
{
    let expected_lease = if return_to_agent { crate::model::agent::v1::BrowserControlLease::Agent }
        else { crate::model::agent::v1::BrowserControlLease::Human };
    let expected_state = if return_to_agent { "returned" } else { "human" };
    if saved.session_id != session_id || saved.status != crate::model::agent::v1::BrowserSessionStatus::Active as i32
        || saved.lease_version != version || saved.lease != expected_lease as i32
        || saved.handoff.as_ref().is_none_or(|h| h.request_id != request_id || h.tab_id != tab_id || h.state != expected_state
            || !saved.tabs.iter().any(|tab| tab.tab_id == h.tab_id)) {
        return Err(BrowserError::invalid("Station acknowledged a different browser control transition"));
    }
    Ok(())
}

async fn with_session<T, Fut>(
    session_id: &str,
    action: impl FnOnce(Arc<SessionHandle>) -> Fut,
) -> Result<T, BrowserError>
where
    Fut: std::future::Future<Output = Result<T, BrowserError>>,
{
    let session = {
        let sessions = registry().lock().expect("browser registry");
        sessions
            .get(session_id)
            .cloned()
            .ok_or_else(|| BrowserError::invalid("browser session not found"))?
    };
    action(session).await
}

/// JS injected into the page to produce one observation. It is the only
/// code that runs in the untrusted page realm, and its output is treated as
/// data: returned strings never feed command construction. Element refs are
/// stamped on the DOM so actions target exactly what was observed.
const SNAPSHOT_JS: &str = r#"
(() => {
  const selector = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=textbox],[role=menuitem],[contenteditable=""],[contenteditable=true],summary';
  const nodes = Array.from(document.querySelectorAll(selector));
  const elements = [];
  nodes.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const ref = 'e' + elements.length;
    el.setAttribute('data-pt-bref', ref);
    elements.push({
      ref,
      tag: el.tagName.toLowerCase(),
      inputType: el.getAttribute('type') || '',
      role: el.getAttribute('role') || '',
      name: (el.innerText || (el.getAttribute('type') === 'password' ? '' : el.value) || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 120),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    });
  });
  return JSON.stringify({
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : '').slice(0, 8000),
    viewport: {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      screenX: window.screenX,
      screenY: window.screenY
    },
    elements
  });
})()
"#;

/// Parse an exposed `g<generation>-e<index>` ref and verify it matches the
/// tab's current observation generation.
fn verify_ref(tab: &TabHandle, exposed: &str) -> Result<String, BrowserError> {
    parse_ref(tab.generation.load(Ordering::Acquire), exposed)
}

fn parse_ref(generation: u64, exposed: &str) -> Result<String, BrowserError> {
    let (gen_part, el_part) = exposed
        .split_once('-')
        .ok_or_else(|| BrowserError::invalid("malformed snapshot ref"))?;
    let observed = gen_part
        .strip_prefix('g')
        .and_then(|value| value.parse::<u64>().ok())
        .ok_or_else(|| BrowserError::invalid("malformed snapshot ref generation"))?;
    if observed != generation {
        return Err(BrowserError::stale());
    }
    if !el_part.strip_prefix('e').is_some_and(|index| !index.is_empty() && index.bytes().all(|byte| byte.is_ascii_digit())) {
        return Err(BrowserError::invalid("malformed snapshot ref element"));
    }
    Ok(el_part.to_string())
}

async fn eval_json(page: &Page, script: String) -> Result<String, BrowserError> {
    page.evaluate(script)
        .await
        .map_err(|error| BrowserError::failed(format!("page evaluate: {error}")))?
        .into_value::<String>()
        .map_err(|error| BrowserError::failed(format!("page evaluate result: {error}")))
}

async fn evaluate_tab(tab: &TabHandle, script: String) -> Result<String, BrowserError> {
    if let Some(native) = &tab.native {
        return native.evaluate(script).await.map_err(|error| {
            if error.contains("timed out") || error.contains("callback cancelled") {
                tab.execution_uncertain.store(true, Ordering::Release);
                BrowserError { code: "BROWSER_STOP_UNCONFIRMED",
                    message: "WebKit cannot confirm script termination. Observe, then explicitly reload this tab before another mutation.".into() }
            } else { BrowserError::failed(error) }
        });
    }
    let guard = tab.page.lock().await;
    let page = guard.as_ref().ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
    eval_json(page, script).await
}

pub(super) fn require_execution_state(session_id: &str, tab_id: &str, mutation: bool, recovery: bool)
    -> Result<(), BrowserError>
{
    let tab = session_handle(session_id)?.tab(tab_id)?;
    validate_execution_state(tab.execution_uncertain.load(Ordering::Acquire), mutation, recovery)
}

fn validate_execution_state(uncertain: bool, mutation: bool, recovery: bool) -> Result<(), BrowserError> {
    if mutation && !recovery && uncertain {
        return Err(BrowserError { code: "BROWSER_STOP_UNCONFIRMED",
            message: "A previous native action has an unknown outcome. Reload this tab explicitly before further changes.".into() });
    }
    Ok(())
}

async fn refresh_location(tab: &TabHandle) -> Result<(), BrowserError> {
    if let Some(native) = &tab.native {
        let state = native.state().await.map_err(BrowserError::failed)?;
        *tab.page_failure.lock().expect("tab failure") = (state.error.clone(), state.crashed);
        *tab.history_availability.lock().expect("tab history") = (state.can_go_back, state.can_go_forward);
        tab.set_location(state.url, state.title);
    } else {
        let guard = tab.page.lock().await;
        let page = guard.as_ref().ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
        tab.set_location(eval_json(page, "location.href".into()).await?, eval_json(page, "document.title".into()).await?);
        sync_history_availability(tab, page).await?;
    }
    Ok(())
}

/// Native delegates update the existing session/tab; delayed events after
/// close are ignored. Starting navigation invalidates refs before any pixels
/// from the next document can be observed.
pub(crate) fn native_page_event(tab: &NativeTab, state: PageState, navigation: bool) {
    let Ok(session) = session_handle(&tab.session_id) else { return; };
    let Ok(handle) = session.tab(&tab.tab_id) else { return; };
    if navigation { handle.generation.fetch_add(1, Ordering::AcqRel); }
    *handle.page_failure.lock().expect("tab failure") = (state.error.clone(), state.crashed);
    *handle.history_availability.lock().expect("tab history") = (state.can_go_back, state.can_go_forward);
    handle.set_location(state.url, state.title);
    emit_meta(&tab.app, &session);
}

pub(crate) fn register_native_popup(tab: NativeTab) -> Result<(), String> {
    // Check admission under the same registry lock used by shutdown's snapshot.
    let registry = registry().lock().expect("browser registry");
    if !CREATION.is_open() { return Err("browser creation is closed during shutdown".into()); }
    let session = registry.get(&tab.session_id).cloned().ok_or("browser session not found")?;
    if session.closing.load(Ordering::Acquire) { return Err("browser session is closing".into()); }
    let tab_id = tab.tab_id.clone();
    session.tabs.lock().expect("browser tabs").push(Arc::new(TabHandle::native(tab)));
    drop(registry);
    let _ = session.app.emit(BROWSER_EVENT, serde_json::json!({
        "sessionId": session.id, "kind": "meta", "meta": session.meta(), "activeTabId": tab_id,
    }));
    Ok(())
}

pub(crate) fn native_human_input_allowed(session_id: &str) -> bool {
    let Ok(session) = session_handle(session_id) else { return false; };
    (!session.agent_bound.load(Ordering::Acquire) || session.human_control.load(Ordering::Acquire))
        && !session.closing.load(Ordering::Acquire)
        && session.admission.lock().expect("browser admission").human_input_confirmed()
        && session.control.try_lock().is_ok()
}

pub(crate) fn native_human_dialog_allowed(session_id: &str) -> bool {
    let Ok(session) = session_handle(session_id) else { return false; };
    !session.closing.load(Ordering::Acquire)
        && !session.agent_transaction.load(Ordering::Acquire)
        && session.admission.lock().expect("browser admission").human_input_confirmed()
        && (!session.agent_bound.load(Ordering::Acquire) || session.human_control.load(Ordering::Acquire))
}

pub(crate) fn native_input_observed(tab: &NativeTab) {
    if let Ok(session) = session_handle(&tab.session_id) {
        if let Ok(handle) = session.tab(&tab.tab_id) {
            handle.generation.fetch_add(1, Ordering::AcqRel);
        }
    }
}

pub(crate) async fn open_tab(session_id: &str, url: String) -> Result<TabMeta, BrowserError> {
    let _creation = CREATION.enter().await?;
    with_session(session_id, |session| async move {
        if session.embedded {
            let pending = NativeTab::create(session.app.clone(), session.id.clone(), format!("tab-{}", ulid::Ulid::new()))
                .await.map_err(BrowserError::failed)?;
            let native = pending.tab.clone();
            let tab = Arc::new(TabHandle::native(native.clone()));
            session.tabs.lock().expect("browser tabs").push(Arc::clone(&tab));
            pending.commit();
            let mut action = PendingTabNavigation { session: session.clone(), tab: tab.clone(), committed: false };
            let result = async {
                let ticket = native.navigate(url).await
                    .map_err(|error| native_navigation_dispatch_error(&native, error))?;
                wait_native_navigation(&native, Some(ticket)).await
            }.await;
            if let Err(error) = result {
                match native.close().await {
                    Ok(()) => {
                        session.tabs.lock().expect("browser tabs").retain(|item| item.id != tab.id);
                        action.committed = true;
                    }
                    Err(cleanup) => {
                        return Err(BrowserError::failed(format!("{}; new tab cleanup pending: {cleanup}", error.message)));
                    }
                }
                return Err(error);
            }
            action.committed = true;
            emit_meta(&session.app, &session);
            return Ok(tab.meta());
        }
        let page = {
            let browser = session.browser.lock().await;
            let browser = browser
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser session is closed"))?;
            browser
                .new_page(&url)
                .await
                .map_err(|error| BrowserError::failed(format!("open tab: {error}")))?
        };
        let tab_id = page.target_id().inner().to_string();
        let tab = Arc::new(TabHandle::new(tab_id, page, url.clone(), String::new()));
        session
            .tabs
            .lock()
            .expect("browser tabs")
            .push(Arc::clone(&tab));
        Ok(tab.meta())
    })
    .await
}

/// A native navigation has not published an outcome. Cancellation synchronously
/// fences that exact tab before releasing control, including existing tabs.
struct PendingTabNavigation {
    session: Arc<SessionHandle>,
    tab: Arc<TabHandle>,
    committed: bool,
}
impl Drop for PendingTabNavigation {
    fn drop(&mut self) {
        if self.committed { return; }
        self.tab.execution_uncertain.store(true, Ordering::Release);
        let generation = self.tab.generation.fetch_add(1, Ordering::AcqRel) + 1;
        self.session.screenshot_required.store(true, Ordering::Release);
        emit_meta(&self.session.app, &self.session);
        if let Some(native) = self.tab.native.clone() {
            let session = self.session.clone();
            let tab = self.tab.clone();
            tauri::async_runtime::spawn(async move {
                let _control = session.control.clone().lock_owned().await;
                if tab.generation.load(Ordering::Acquire) != generation { return; }
                if let Err(error) = native.history("stop".into()).await {
                    let _ = native.app.emit("embedded-browser://event", serde_json::json!({
                        "sessionId": native.session_id, "tabId": native.tab_id,
                        "kind": "cleanup-error", "error": error,
                    }));
                }
            });
        }
    }
}

pub(crate) async fn close_tab(session_id: &str, tab_id: String) -> Result<(), BrowserError> {
    with_session(session_id, |session| async move {
        stop_cast(&session, &tab_id);
        let tab = session.tab(&tab_id)?;
        if let Some(native) = &tab.native { native.close().await.map_err(BrowserError::failed)?; }
        if let Some(page) = tab.page.lock().await.take() {
            page.close()
                .await
                .map_err(|error| BrowserError::failed(format!("close tab: {error}")))?;
        }
        session
            .tabs
            .lock()
            .expect("browser tabs")
            .retain(|candidate| candidate.id != tab_id);
        emit_meta(&session.app, &session);
        Ok(())
    })
    .await
}

pub(crate) async fn list_tabs(session_id: &str) -> Result<Vec<TabMeta>, BrowserError> {
    with_session(session_id, |session| async move {
        Ok(session
            .tabs
            .lock()
            .expect("browser tabs")
            .iter()
            .map(|tab| tab.meta())
            .collect())
    })
    .await
}

async fn bump_generation(
    app: Option<&AppHandle>,
    session: &Arc<SessionHandle>,
    tab: &TabHandle,
) -> Result<(), BrowserError> {
    tab.generation.fetch_add(1, Ordering::AcqRel);
    if tab.native.is_some() {
        refresh_location(tab).await?;
        evaluate_tab(tab, "document.querySelectorAll('[data-pt-bref]').forEach(el => el.removeAttribute('data-pt-bref')); 'ok'".into()).await?;
        if let Some(app) = app { emit_meta(app, session); }
        return Ok(());
    }
    // Observed elements belong to the old generation; drop their DOM stamps.
    let guard = tab.page.lock().await;
    if let Some(page) = guard.as_ref() {
        sync_history_availability(tab, page).await?;
        let _ = eval_json(
            page,
            "document.querySelectorAll('[data-pt-bref]').forEach(el => el.removeAttribute('data-pt-bref')); 'ok'".to_string(),
        )
        .await;
    }
    drop(guard);
    if let Some(app) = app {
        emit_meta(app, session);
    }
    Ok(())
}

async fn sync_history_availability(tab: &TabHandle, page: &Page) -> Result<(), BrowserError> {
    let history = page.execute(GetNavigationHistoryParams::default()).await
        .map_err(|error| BrowserError::failed(format!("read navigation history: {error}")))?.result;
    *tab.history_availability.lock().expect("tab history") = (
        history.current_index > 0,
        history.current_index + 1 < history.entries.len() as i64,
    );
    Ok(())
}

/// Called only while the original agent control guard is still held, after
/// its cancelled action future has released the Page lock. It preserves the
/// task browser, cookies and form state, and invalidates old element refs.
async fn stop_agent_action(
    app: &AppHandle, session_id: &str, tab_id: &str,
) -> Result<TabMeta, BrowserError> {
    with_session(session_id, |session| async move {
        let tab = session.tab(tab_id)?;
        tab.generation.fetch_add(1, Ordering::AcqRel);
        session.screenshot_required.store(true, Ordering::Release);
        emit_meta(app, &session);
        if let Some(native) = &tab.native {
            tab.execution_uncertain.store(true, Ordering::Release);
            native.history("stop".into()).await.map_err(BrowserError::failed)?;
            refresh_location(&tab).await?;
            return Err(BrowserError { code: "BROWSER_STOP_UNCONFIRMED",
                message: "Navigation stopped, but public WebKit APIs cannot confirm arbitrary script termination. Reload this tab before another mutation.".into() });
        }
        let guard = tab.page.lock().await;
        let page = guard.as_ref().ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
        // Independent commands: terminating a stuck evaluation must not wait
        // for navigation, and stopping navigation must not wait for JS.
        let (loading, script) = tokio::join!(
            page.execute(chromiumoxide::cdp::browser_protocol::page::StopLoadingParams::default()),
            page.execute(chromiumoxide::cdp::js_protocol::runtime::TerminateExecutionParams::default()),
        );
        loading.map_err(|error| BrowserError::failed(format!("stop page loading: {error}")))?;
        script.map_err(|error| BrowserError::failed(format!("stop page execution: {error}")))?;
        let location = eval_json(page, "location.href".to_string()).await?;
        let title = eval_json(page, "document.title".to_string()).await?;
        tab.set_location(location, title);
        eval_json(page,
            "document.querySelectorAll('[data-pt-bref]').forEach(el => el.removeAttribute('data-pt-bref')); 'ok'".to_string(),
        ).await?;
        emit_meta(app, &session);
        Ok(tab.meta())
    }).await
}

pub(crate) async fn navigate(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    url: String,
) -> Result<TabMeta, BrowserError> {
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        if let Some(native) = &tab.native {
            let mut pending = PendingTabNavigation { session: session.clone(), tab: tab.clone(), committed: false };
            let ticket = match native.navigate(url).await {
                Ok(ticket) => ticket,
                Err(error) => {
                    pending.committed = !native_dispatch_unconfirmed(&error);
                    return Err(native_navigation_dispatch_error(native, error));
                }
            };
            let replaced = wait_native_navigation(native, Some(ticket)).await?;
            pending.committed = true;
            if replaced { tab.execution_uncertain.store(false, Ordering::Release); }
            require_execution_state(session_id, &tab_id, true, false)?;
            bump_generation(Some(&app), &session, &tab).await?;
            return Ok(tab.meta());
        }
        {
            let guard = tab.page.lock().await;
            let page = guard
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
            page.goto(url)
                .await
                .map_err(|error| BrowserError::failed(format!("navigate: {error}")))?;
            page.wait_for_navigation()
                .await
                .map_err(|error| BrowserError::failed(format!("wait navigation: {error}")))?;
            let location: String = eval_json(page, "location.href".to_string()).await?;
            let title: String = eval_json(page, "document.title".to_string()).await?;
            tab.set_location(location, title);
        }
        bump_generation(Some(&app), &session, &tab).await?;
        Ok(tab.meta())
    })
    .await
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum HistoryDirection {
    Back,
    Forward,
    Reload,
}

async fn wait_native_navigation(native: &NativeTab, ticket: Option<crate::application::embedded_browser::NavigationTicket>) -> Result<bool, BrowserError> {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let state = match native.state().await {
            Ok(state) => state,
            Err(error) if error.starts_with("BROWSER_INVALID_ARGUMENT:") => return Err(BrowserError::invalid(error)),
            Err(error) => return Err(stop_unconfirmed_navigation(native, error).await),
        };
        if let Some(ticket) = ticket {
            if let Some(replaced) = navigation_result(&state, ticket)? { return Ok(replaced); }
        } else if !state.loading {
            return Ok(false);
        }
        if Instant::now() >= deadline {
            return Err(stop_unconfirmed_navigation(native, "Navigation timed out".into()).await);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn native_dispatch_unconfirmed(error: &str) -> bool {
    error.contains("timed out") || error.contains("callback cancelled")
}

fn fence_unconfirmed_navigation(native: &NativeTab, cause: String) -> BrowserError {
    // This must run synchronously before stopLoading or another main-thread await.
    if let Ok(session) = session_handle(&native.session_id) {
        if let Ok(tab) = session.tab(&native.tab_id) {
            tab.execution_uncertain.store(true, Ordering::Release);
            tab.generation.fetch_add(1, Ordering::AcqRel);
            session.screenshot_required.store(true, Ordering::Release);
            emit_meta(&session.app, &session);
        }
    }
    BrowserError { code: "BROWSER_STOP_UNCONFIRMED",
        message: format!("{cause}. Navigation outcome is unconfirmed; explicitly reload this tab before more changes.") }
}

fn native_navigation_dispatch_error(native: &NativeTab, error: String) -> BrowserError {
    if native_dispatch_unconfirmed(&error) { fence_unconfirmed_navigation(native, error) }
    else if error.starts_with("BROWSER_INVALID_ARGUMENT:") { BrowserError::invalid(error) }
    else { BrowserError::failed(error) }
}

async fn stop_unconfirmed_navigation(native: &NativeTab, cause: String) -> BrowserError {
    let error = fence_unconfirmed_navigation(native, cause);
    // Stopping loading does not confirm arbitrary JS termination or clear the fence.
    let _ = native.history("stop".into()).await;
    error
}

fn navigation_result(state: &PageState, ticket: crate::application::embedded_browser::NavigationTicket)
    -> Result<Option<bool>, BrowserError>
{
    if let Some(outcome) = state.navigation_outcomes.iter().find(|outcome| outcome.id == ticket.id) {
        if let Some(error) = &outcome.error { return Err(BrowserError::failed(format!("native navigation: {error}"))); }
        return Ok(Some(outcome.document_revision > ticket.document_revision));
    }
    if state.navigation_id != ticket.id {
        return Err(BrowserError::failed("native navigation was superseded; observe the current page"));
    }
    Ok(None)
}

async fn wait_after_native_action(native: &NativeTab, baseline: PageState) -> Result<(), BrowserError> {
    let state = match native.state().await {
        Ok(state) => state,
        Err(error) if error.starts_with("BROWSER_INVALID_ARGUMENT:") => return Err(BrowserError::invalid(error)),
        Err(error) => return Err(stop_unconfirmed_navigation(native, error).await),
    };
    if state.navigation_id == baseline.navigation_id { return Ok(()); }
    wait_native_navigation(native, Some(crate::application::embedded_browser::NavigationTicket {
        id: state.navigation_id, document_revision: baseline.document_revision,
    })).await.map(|_| ())
}

pub(crate) async fn history(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    direction: HistoryDirection,
) -> Result<TabMeta, BrowserError> {
    require_execution_state(session_id, &tab_id, true, matches!(direction, HistoryDirection::Reload))?;
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        if let Some(native) = &tab.native {
            let action = match direction { HistoryDirection::Back => "back",
                HistoryDirection::Forward => "forward", HistoryDirection::Reload => "reload" };
            let mut pending = PendingTabNavigation { session: session.clone(), tab: tab.clone(), committed: false };
            let ticket = match native.history(action.into()).await {
                Ok(ticket) => ticket,
                Err(error) => {
                    pending.committed = !native_dispatch_unconfirmed(&error);
                    return Err(native_navigation_dispatch_error(native, error));
                }
            };
            let replaced = wait_native_navigation(native, ticket).await?;
            pending.committed = true;
            if matches!(direction, HistoryDirection::Reload) && replaced {
                tab.execution_uncertain.store(false, Ordering::Release);
            }
            require_execution_state(session_id, &tab_id, true, false)?;
            bump_generation(Some(&app), &session, &tab).await?;
            return Ok(tab.meta());
        }
        {
            let guard = tab.page.lock().await;
            let page = guard
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
            match direction {
                HistoryDirection::Reload => {
                    page.reload()
                        .await
                        .map_err(|error| BrowserError::failed(format!("reload: {error}")))?;
                }
                HistoryDirection::Back | HistoryDirection::Forward => {
                    let history = page.execute(GetNavigationHistoryParams::default()).await
                        .map_err(|error| BrowserError::failed(format!("read navigation history: {error}")))?.result;
                    let offset = if matches!(direction, HistoryDirection::Back) { -1 } else { 1 };
                    let index = history.current_index + offset;
                    let Some(entry) = usize::try_from(index).ok().and_then(|index| history.entries.get(index)) else {
                        return Ok(tab.meta());
                    };
                    page.execute(NavigateToHistoryEntryParams::new(entry.id)).await
                        .map_err(|error| BrowserError::failed(format!("navigate history: {error}")))?;
                }
            }
            let _ = page.wait_for_navigation().await;
            let location: String = eval_json(page, "location.href".to_string()).await?;
            let title: String = eval_json(page, "document.title".to_string()).await?;
            tab.set_location(location, title);
        }
        bump_generation(Some(&app), &session, &tab).await?;
        Ok(tab.meta())
    })
    .await
}

pub(crate) async fn snapshot(
    session_id: &str,
    tab_id: String,
) -> Result<SnapshotResult, BrowserError> {
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        // Each observation starts a new generation even within the same
        // document: refs from an earlier snapshot must not survive an
        // explicit re-observe.
        tab.generation.fetch_add(1, Ordering::AcqRel);
        let (json, location, title) = {
            let json = evaluate_tab(&tab, SNAPSHOT_JS.to_string()).await?;
            let parsed: serde_json::Value = serde_json::from_str(&json)
                .map_err(|error| BrowserError::failed(format!("decode snapshot: {error}")))?;
            let location = parsed
                .get("url")
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            let title = parsed
                .get("title")
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            (json, location, title)
        };
        tab.set_location(location, title);
        let parsed: serde_json::Value = serde_json::from_str(&json)
            .map_err(|error| BrowserError::failed(format!("decode snapshot: {error}")))?;
        let text = parsed
            .get("text")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        let viewport_value = parsed
            .get("viewport")
            .cloned()
            .unwrap_or(serde_json::json!({}));
        let viewport = ViewportInfo {
            inner_width: viewport_value
                .get("innerWidth")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            inner_height: viewport_value
                .get("innerHeight")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            outer_width: viewport_value
                .get("outerWidth")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            outer_height: viewport_value
                .get("outerHeight")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            screen_x: viewport_value
                .get("screenX")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
            screen_y: viewport_value
                .get("screenY")
                .and_then(|v| v.as_i64())
                .unwrap_or(0),
        };
        let generation = tab.generation.load(Ordering::Acquire);
        let mut elements = Vec::new();
        if let Some(items) = parsed.get("elements").and_then(|value| value.as_array()) {
            for item in items {
                let el_ref = item
                    .get("ref")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default();
                elements.push(ElementInfo {
                    ref_id: format!("g{generation}-{el_ref}"),
                    tag: item
                        .get("tag")
                        .and_then(|value| value.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    input_type: item
                        .get("inputType")
                        .and_then(|value| value.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    role: item
                        .get("role")
                        .and_then(|value| value.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    name: item
                        .get("name")
                        .and_then(|value| value.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    x: item.get("x").and_then(|v| v.as_i64()).unwrap_or(0),
                    y: item.get("y").and_then(|v| v.as_i64()).unwrap_or(0),
                    width: item.get("width").and_then(|v| v.as_i64()).unwrap_or(0),
                    height: item.get("height").and_then(|v| v.as_i64()).unwrap_or(0),
                });
            }
        }
        Ok(SnapshotResult {
            tab: tab.meta(),
            lease: if session.human_control.load(Ordering::Acquire) { "human" } else { "agent" }.to_string(),
            text,
            viewport,
            elements,
        })
    })
    .await
}

fn element_action_js(el_ref: &str, action: &str) -> String {
    // el_ref is the stamped attribute token we minted; page content is only
    // ever read, never interpolated as code.
    format!(
        r#"
(() => {{
  const el = document.querySelector('[data-pt-bref="{el_ref}"]');
  if (!el) return JSON.stringify({{ok:false, code:'BROWSER_SNAPSHOT_REF_STALE'}});
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return JSON.stringify({{ok:false, code:'BROWSER_ELEMENT_NOT_INTERACTABLE'}});
  el.scrollIntoView({{block:'center'}});
  {action}
  return JSON.stringify({{ok:true}});
}})()
"#
    )
}

pub(crate) async fn click(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    exposed_ref: String,
) -> Result<TabMeta, BrowserError> {
    require_execution_state(session_id, &tab_id, true, false)?;
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        let el_ref = verify_ref(&tab, &exposed_ref)?;
        tab.generation.fetch_add(1, Ordering::AcqRel);
        emit_meta(&app, &session);
        if tab.native.is_some() {
            let baseline = tab.native.as_ref().unwrap().state().await.map_err(BrowserError::failed)?;
            check_action_result(&evaluate_tab(&tab, element_action_js(&el_ref, "el.click();")).await?)?;
            if let Some(native) = &tab.native { wait_after_native_action(native, baseline).await?; }
            bump_generation(Some(&app), &session, &tab).await?;
            return Ok(tab.meta());
        }
        let result = {
            let guard = tab.page.lock().await;
            let page = guard
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
            eval_json(page, element_action_js(&el_ref, "el.click();")).await?
        };
        check_action_result(&result)?;
        // A click may navigate; force a fresh generation regardless.
        {
            let guard = tab.page.lock().await;
            if let Some(page) = guard.as_ref() {
                let _ = page.wait_for_navigation().await;
                let location = eval_json(page, "location.href".to_string())
                    .await
                    .unwrap_or_default();
                let title = eval_json(page, "document.title".to_string())
                    .await
                    .unwrap_or_default();
                tab.set_location(location, title);
            }
        }
        bump_generation(Some(&app), &session, &tab).await?;
        Ok(tab.meta())
    })
    .await
}

pub(crate) async fn fill(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    exposed_ref: String,
    value: String,
) -> Result<TabMeta, BrowserError> {
    require_execution_state(session_id, &tab_id, true, false)?;
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        let el_ref = verify_ref(&tab, &exposed_ref)?;
        tab.generation.fetch_add(1, Ordering::AcqRel);
        emit_meta(&app, &session);
        let encoded = serde_json::to_string(&value).unwrap_or_else(|_| "\"\"".to_string());
        // The value is a user/agent instruction string, assigned through the
        // page's own input machinery; page content is never read back as a
        // command.
        let action = format!(
            "const value = {encoded};\
             if (el.isContentEditable) {{ el.textContent = value; }} \
             else {{ const proto = Object.getOwnPropertyDescriptor( \
               el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype, 'value'); \
               if (proto && proto.set) {{ proto.set.call(el, value); }} else {{ el.value = value; }} \
               el.dispatchEvent(new Event('input', {{bubbles:true}})); \
               el.dispatchEvent(new Event('change', {{bubbles:true}})); }} \
             el.focus();"
        );
        let result = evaluate_tab(&tab, element_action_js(&el_ref, &action)).await?;
        check_action_result(&result)?;
        emit_meta(&app, &session);
        Ok(tab.meta())
    })
    .await
}

pub(crate) async fn submit(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    exposed_ref: String,
) -> Result<TabMeta, BrowserError> {
    require_execution_state(session_id, &tab_id, true, false)?;
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        let el_ref = verify_ref(&tab, &exposed_ref)?;
        tab.generation.fetch_add(1, Ordering::AcqRel);
        emit_meta(&app, &session);
        if tab.native.is_some() {
            let baseline = tab.native.as_ref().unwrap().state().await.map_err(BrowserError::failed)?;
            check_action_result(&evaluate_tab(&tab, element_action_js(&el_ref,
                "if (el.form) { el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); } else { el.click(); }")).await?)?;
            if let Some(native) = &tab.native { wait_after_native_action(native, baseline).await?; }
            bump_generation(Some(&app), &session, &tab).await?;
            return Ok(tab.meta());
        }
        let result = {
            let guard = tab.page.lock().await;
            let page = guard
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
            eval_json(
                page,
                element_action_js(
                    &el_ref,
                    "if (el.form) { el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); } else { el.click(); }",
                ),
            )
            .await?
        };
        check_action_result(&result)?;
        {
            let guard = tab.page.lock().await;
            if let Some(page) = guard.as_ref() {
                let _ = page.wait_for_navigation().await;
                let location = eval_json(page, "location.href".to_string()).await.unwrap_or_default();
                let title = eval_json(page, "document.title".to_string()).await.unwrap_or_default();
                tab.set_location(location, title);
            }
        }
        bump_generation(Some(&app), &session, &tab).await?;
        Ok(tab.meta())
    })
    .await
}

fn check_action_result(json: &str) -> Result<(), BrowserError> {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(json) {
        if value.get("ok").and_then(|ok| ok.as_bool()) == Some(true) {
            return Ok(());
        }
        if value.get("code").and_then(|code| code.as_str()) == Some("BROWSER_SNAPSHOT_REF_STALE") {
            return Err(BrowserError::stale());
        }
        return Err(BrowserError::failed(format!(
            "page rejected action: {json}"
        )));
    }
    Err(BrowserError::failed("malformed action result"))
}

pub(crate) async fn screenshot(session_id: &str, tab_id: String) -> Result<Vec<u8>, BrowserError> {
    capture_screenshot(session_id, tab_id)
        .await
        .map(|(bytes, _)| bytes)
}

pub(crate) async fn capture_screenshot(
    session_id: &str,
    tab_id: String,
) -> Result<(Vec<u8>, TabMeta), BrowserError> {
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        if let Some(native) = &tab.native {
            let bytes = native.screenshot().await.map_err(BrowserError::failed)?;
            return Ok((bytes, tab.meta()));
        }
        let guard = tab.page.lock().await;
        let page = guard
            .as_ref()
            .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?;
        let params = ScreenshotParams::builder()
            .format(CaptureScreenshotFormat::Png)
            .build();
        let bytes = page
            .screenshot(params)
            .await
            .map_err(|error| BrowserError::failed(format!("screenshot: {error}")))?;
        Ok((bytes, tab.meta()))
    })
    .await
}

// ── Live screencast + human input bridge ────────────────────────────────
//
// The workbench panel renders the real page through Page.startScreencast and
// forwards pointer/keyboard events through the CDP Input domain. Human input
// always works: it shares the Page with the agent instead of opening a
// separate window.

/// Minimum interval between location polls. Screencast frames do not carry
/// the URL; throttled eval keeps the address bar/tab title live without
/// issuing a CDP round-trip per frame.
const LOCATION_POLL_MS: u64 = 500;

/// Fixed screencast surface for the headless/CI mode. Headless Chrome ignores
/// runtime bounds changes, so the browser launches at this size and the panel
/// fits the frame using object-contain.
const SURFACE_WIDTH: u32 = 480;
const SURFACE_HEIGHT: u32 = 760;

/// Size of the REAL local browser window in the default headful product mode.
const DESKTOP_WINDOW_WIDTH: u32 = 1280;
const DESKTOP_WINDOW_HEIGHT: u32 = 840;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FramePayload {
    session_id: String,
    tab_id: String,
    data_b64: String,
    width: i64,
    height: i64,
}

fn stop_cast(session: &SessionHandle, tab_id: &str) {
    if let Some(sender) = session.casts.lock().expect("browser casts").remove(tab_id) {
        let _ = sender.send(());
    }
}

pub(crate) async fn start_screencast(
    app: AppHandle,
    session_id: &str,
    tab_id: String,
    width: i64,
    height: i64,
) -> Result<(), BrowserError> {
    with_session(session_id, |session| async move {
        let tab = session.tab(&tab_id)?;
        let page = {
            let guard = tab.page.lock().await;
            guard
                .as_ref()
                .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?
                .clone()
        };

        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
        // Install and signal the predecessor through a single registry update.
        let predecessor = session
            .casts
            .lock()
            .expect("browser casts")
            .insert(tab_id.clone(), stop_tx);
        if let Some(sender) = predecessor {
            let _ = sender.send(());
        }

        let app = app.clone();
        let session = Arc::clone(&session);
        tauri::async_runtime::spawn(run_screencast(
            app,
            session,
            tab,
            page,
            width.max(1),
            height.max(1),
            stop_rx,
        ));
        Ok(())
    })
    .await
}

pub(crate) async fn stop_screencast(session_id: &str, tab_id: String) -> Result<(), BrowserError> {
    with_session(session_id, |session| async move {
        stop_cast(&session, &tab_id);
        Ok(())
    })
    .await
}

async fn run_screencast(
    app: AppHandle,
    session: Arc<SessionHandle>,
    tab: Arc<TabHandle>,
    page: Page,
    width: i64,
    height: i64,
    mut stopped: tokio::sync::oneshot::Receiver<()>,
) {
    // CDP has one screencast per Page and StopScreencast carries no stream ID.
    // Hold the tab's guard until StopScreencast completes so a predecessor
    // cannot stop the successor. A canceled waiter must never start a cast.
    let _cast = tab.screencast.lock().await;
    if !matches!(
        stopped.try_recv(),
        Err(tokio::sync::oneshot::error::TryRecvError::Empty)
    ) {
        return;
    }

    // Register the frame listener before starting the stream so the first
    // frames cannot be missed.
    let mut frames = match page.event_listener::<EventScreencastFrame>().await {
        Ok(frames) => frames,
        Err(error) => {
            tracing::warn!(error = %error, "browser: screencast listener failed");
            return;
        }
    };

    // Headless targets need explicit activation to receive input focus for
    // forwarded pointer/keyboard events (text entry, checkboxes, buttons).
    let _ = page.bring_to_front().await;

    // The panel is a narrow rail while the managed Chrome window launches at a
    // fixed desktop size. Without a viewport override the screencast keeps the
    // wide window aspect and the UI letterboxes the real page into a small
    // strip with large blank bands ("the browser does not open real content").
    // Drive the layout viewport to the panel's CSS size so frames are 1:1 with
    // the slot; DSF 1 keeps CDP input coordinates aligned with CSS pixels.
    let metrics = SetDeviceMetricsOverrideParams::builder()
        .width(width)
        .height(height)
        .device_scale_factor(1.0)
        .mobile(false)
        .build();
    match metrics {
        Ok(params) => {
            if let Err(error) = page.execute(params).await {
                tracing::warn!(error = %error, width, height, "browser: device metrics override failed");
            }
        }
        Err(error) => tracing::warn!(error = %error, "browser: invalid device metrics override"),
    }

    let start = StartScreencastParams::builder()
        .format(StartScreencastFormat::Jpeg)
        .quality(60)
        .every_nth_frame(1)
        .build();
    if let Err(error) = page.execute(start).await {
        tracing::warn!(error = %error, "browser: start screencast failed");
        return;
    }
    tracing::debug!(tab_id = %tab.id, "browser: screencast started");

    let mut last_location_poll = Instant::now();
    let mut first_frame = true;
    loop {
        tokio::select! {
            _ = &mut stopped => break,
            frame = frames.next() => {
                let Some(frame) = frame else { break };
                let ack = ScreencastFrameAckParams::new(frame.session_id);
                let _ = page.execute(ack).await;
                // CDP delivers screencast bytes already base64-encoded.
                let data_b64: &str = frame.data.as_ref();
                let payload = FramePayload {
                    session_id: session.id.clone(),
                    tab_id: tab.id.clone(),
                    data_b64: data_b64.to_string(),
                    width: frame.metadata.device_width as i64,
                    height: frame.metadata.device_height as i64,
                };
                let emitted = app.emit(BROWSER_FRAME_EVENT, payload);
                if first_frame {
                    tracing::debug!(tab_id = %tab.id, delivered = emitted.is_ok(), "browser: first screencast frame");
                    first_frame = false;
                }

                if last_location_poll.elapsed() >= Duration::from_millis(LOCATION_POLL_MS) {
                    last_location_poll = Instant::now();
                    sync_tab_location(&app, &session, &tab, &page).await;
                }
            }
        }
    }

    let stopped = page.execute(StopScreencastParams::default()).await;
    tracing::debug!(tab_id = %tab.id, acknowledged = stopped.is_ok(), "browser: screencast stopped");
    // Restore the page's natural viewport before this supervisor releases the
    // tab lock; a successor applies its own metrics before starting a cast.
    if let Err(error) = page.execute(ClearDeviceMetricsOverrideParams::default()).await {
        tracing::debug!(error = %error, tab_id = %tab.id, "browser: clear device metrics failed");
    }
}

async fn sync_tab_location(
    app: &AppHandle,
    session: &Arc<SessionHandle>,
    tab: &Arc<TabHandle>,
    page: &Page,
) {
    let location = eval_json(page, "location.href".to_string())
        .await
        .unwrap_or_default();
    let title = eval_json(page, "document.title".to_string())
        .await
        .unwrap_or_default();
    let previous = tab.meta().url;
    let previous_history = *tab.history_availability.lock().expect("tab history");
    let _ = sync_history_availability(tab, page).await;
    let current_history = *tab.history_availability.lock().expect("tab history");
    if location != previous || previous_history != current_history
        || title != tab.meta().title {
        tab.set_location(location, title);
        emit_meta(app, session);
    }
}

fn map_mouse_button(button: &str) -> Option<MouseButton> {
    match button {
        "left" => Some(MouseButton::Left),
        "right" => Some(MouseButton::Right),
        "middle" => Some(MouseButton::Middle),
        _ => None,
    }
}

/// Forwarded human pointer event. `kind` is moved | pressed | released.
pub(crate) async fn send_mouse(
    session_id: &str,
    tab_id: String,
    kind: String,
    x: f64,
    y: f64,
    button: String,
    buttons: i64,
    click_count: i64,
) -> Result<(), BrowserError> {
    let event_type = match kind.as_str() {
        "moved" => DispatchMouseEventType::MouseMoved,
        "pressed" => DispatchMouseEventType::MousePressed,
        "released" => DispatchMouseEventType::MouseReleased,
        _ => {
            return Err(BrowserError::invalid(
                "mouse kind must be moved, pressed or released",
            ))
        }
    };
    let params = DispatchMouseEventParams {
        r#type: event_type,
        x,
        y,
        modifiers: None,
        timestamp: None,
        button: map_mouse_button(&button),
        buttons: Some(buttons),
        click_count: Some(click_count),
        force: None,
        tangential_pressure: None,
        tilt_x: None,
        tilt_y: None,
        twist: None,
        delta_x: None,
        delta_y: None,
        pointer_type: None,
    };
    with_page(session_id, &tab_id, |page| async move {
        page.execute(params)
            .await
            .map(|_| ())
            .map_err(|error| BrowserError::failed(format!("dispatch mouse: {error}")))
    })
    .await
}

pub(crate) async fn send_wheel(
    session_id: &str,
    tab_id: String,
    x: f64,
    y: f64,
    delta_x: f64,
    delta_y: f64,
) -> Result<(), BrowserError> {
    let params = DispatchMouseEventParams {
        r#type: DispatchMouseEventType::MouseWheel,
        x,
        y,
        modifiers: None,
        timestamp: None,
        button: None,
        buttons: Some(0),
        click_count: Some(0),
        force: None,
        tangential_pressure: None,
        tilt_x: None,
        tilt_y: None,
        twist: None,
        delta_x: Some(delta_x),
        delta_y: Some(delta_y),
        pointer_type: None,
    };
    with_page(session_id, &tab_id, |page| async move {
        page.execute(params)
            .await
            .map(|_| ())
            .map_err(|error| BrowserError::failed(format!("dispatch wheel: {error}")))
    })
    .await
}

/// Forwarded human keyboard event. `kind` is down | up | char.
pub(crate) async fn send_key(
    session_id: &str,
    tab_id: String,
    kind: String,
    key: String,
    code: String,
    modifiers: i64,
) -> Result<(), BrowserError> {
    let event_type = match kind.as_str() {
        "down" => DispatchKeyEventType::RawKeyDown,
        "up" => DispatchKeyEventType::KeyUp,
        "char" => DispatchKeyEventType::Char,
        _ => return Err(BrowserError::invalid("key kind must be down, up or char")),
    };
    let params = DispatchKeyEventParams {
        r#type: event_type,
        modifiers: Some(modifiers),
        timestamp: None,
        text: None,
        unmodified_text: None,
        key_identifier: None,
        code: Some(code),
        key: Some(key),
        windows_virtual_key_code: None,
        native_virtual_key_code: None,
        auto_repeat: None,
        is_keypad: None,
        is_system_key: None,
        location: None,
        commands: None,
    };
    with_page(session_id, &tab_id, |page| async move {
        page.execute(params)
            .await
            .map(|_| ())
            .map_err(|error| BrowserError::failed(format!("dispatch key: {error}")))
    })
    .await
}

/// Commits composed text (printable input typed in the host webview,
/// including IME compositions on compositionend) directly into the focused
/// page element.
pub(crate) async fn insert_text(
    session_id: &str,
    tab_id: String,
    text: String,
) -> Result<(), BrowserError> {
    with_page(session_id, &tab_id, |page| async move {
        page.execute(InsertTextParams { text })
            .await
            .map(|_| ())
            .map_err(|error| BrowserError::failed(format!("insert text: {error}")))
    })
    .await
}

async fn with_page<T, Fut>(
    session_id: &str,
    tab_id: &str,
    action: impl FnOnce(Page) -> Fut,
) -> Result<T, BrowserError>
where
    Fut: std::future::Future<Output = Result<T, BrowserError>>,
{
    let _control = acquire_human_control(session_id).await?;
    require_execution_state(session_id, tab_id, true, false)?;
    with_session(session_id, |session| async move {
        let tab = session.tab(tab_id)?;
        let guard = tab.page.lock().await;
        let page = guard
            .as_ref()
            .ok_or_else(|| BrowserError::invalid("browser tab is closed"))?
            .clone();
        drop(guard);
        action(page).await
    })
    .await
}

pub(crate) async fn inspect(session_id: &str) -> Result<BrowserMeta, BrowserError> {
    // Inspect is always allowed, including after timeout/disconnect: callers
    // use current tab state to decide whether a mutation may be retried.
    with_session(session_id, |session| async move { Ok(session.meta()) }).await
}

pub(crate) async fn remove_session(app: AppHandle, session_id: &str) -> Result<(), BrowserError> {
    let Ok(session) = session_handle(session_id) else { return Ok(()); };
    // Teardown waits for a complete action/control receipt, just like takeover.
    let _control = Arc::clone(&session.control).lock_owned().await;
    session.closing.store(true, Ordering::Release);
    if let Err(error) = session.close().await {
        emit_meta(&app, &session);
        return Err(error);
    }
    {
        registry().lock().expect("browser registry").remove(session_id);
        let payload = serde_json::json!({
            "sessionId": session_id,
            "kind": "closed",
            "status": "closed",
        });
        let _ = app.emit(BROWSER_EVENT, payload);
    }
    Ok(())
}

pub(crate) async fn shutdown(app: AppHandle) -> Result<(), BrowserError> {
    let admission = CREATION.shutdown().await;
    let ids = registry().lock().expect("browser registry").keys().cloned().collect::<Vec<_>>();
    let mut failure = None;
    for id in ids {
        if let Err(error) = remove_session(app.clone(), &id).await { failure = Some(error); }
    }
    if let Err(error) = crate::application::embedded_browser::shutdown(app).await {
        failure = Some(BrowserError::failed(error));
    }
    if let Some(error) = failure { return Err(error); }
    if !registry().lock().expect("browser registry").is_empty() {
        return Err(BrowserError::failed("browser registry did not drain"));
    }
    admission.commit();
    Ok(())
}

pub(crate) fn list_sessions() -> Vec<BrowserMeta> {
    registry()
        .lock()
        .expect("browser registry")
        .values()
        .map(|session| session.meta())
        .collect()
}

fn emit_meta(app: &AppHandle, session: &Arc<SessionHandle>) {
    let _ = app.emit(
        BROWSER_EVENT,
        serde_json::json!({
            "sessionId": session.id,
            "kind": "meta",
            "meta": session.meta(),
        }),
    );
}

#[cfg(test)]
mod tests {
    use super::parse_ref;

    #[test]
    fn original_navigation_settles_after_next_navigation_started() {
        use crate::application::embedded_browser::{NavigationOutcome, NavigationTicket, PageState};
        let ticket = NavigationTicket { id: 10, document_revision: 0 };
        let mut state = PageState { navigation_id: 11, loading: true,
            navigation_outcomes: vec![NavigationOutcome { id: 10, document_revision: 1, error: None }],
            ..Default::default() };
        assert_eq!(super::navigation_result(&state, ticket).unwrap(), Some(true));
        state.navigation_outcomes[0].error = Some("superseded".into());
        assert!(super::navigation_result(&state, ticket).is_err());
        state.navigation_outcomes.clear();
        assert!(super::navigation_result(&state, ticket).is_err());
        state.navigation_id = 10;
        state.error = Some("historical page failure".into());
        state.loading = false;
        assert_eq!(super::navigation_result(&state, ticket).unwrap(), None);
    }

    #[test]
    fn control_receipt_requires_exact_lease_version_and_action() {
        use crate::model::agent::v1::{BrowserControlLease, BrowserHandoff, BrowserSession, BrowserSessionStatus, BrowserTab};
        let saved = BrowserSession {
            session_id: "session".into(), status: BrowserSessionStatus::Active as i32,
            lease: BrowserControlLease::Human as i32, lease_version: 2,
            tabs: vec![BrowserTab { tab_id: "tab".into(), ..Default::default() }],
            handoff: Some(BrowserHandoff { request_id: "request".into(), tab_id: "tab".into(),
                state: "human".into(), ..Default::default() }), ..Default::default()
        };
        assert!(super::validate_control_receipt(&saved, "session", "request", "tab", 2, false).is_ok());
        assert!(super::validate_control_receipt(&saved, "session", "request", "tab", 2, true).is_err());
        assert!(super::validate_control_receipt(&saved, "session", "request", "tab", 3, false).is_err());
        assert!(super::validate_control_receipt(&saved, "session", "other-request", "tab", 2, false).is_err());
        assert!(super::validate_control_receipt(&saved, "session", "request", "other-tab", 2, false).is_err());
        let mut wrong = saved.clone();
        wrong.tabs.clear();
        assert!(super::validate_control_receipt(&wrong, "session", "request", "tab", 2, false).is_err());
        wrong = saved.clone();
        wrong.handoff.as_mut().unwrap().state = "waiting".into();
        assert!(super::validate_control_receipt(&wrong, "session", "request", "tab", 2, false).is_err());
    }

    fn pending_fixture() -> (super::BrowserAdmission, crate::model::agent::v1::BrowserSession, super::BrowserBatchIdentity) {
        use crate::model::agent::v1 as agent;
        let scope = crate::application::station_runtime::client::StationRequestScope {
            station_peer_id: "original-station".into(), lifecycle_generation: 7,
        };
        let batch = super::BrowserBatchIdentity { scope: scope.clone(), device_id: "original-device".into(),
            conversation_id: "original-conversation".into(), turn_id: "original-turn".into(),
            attempt_id: "original-attempt".into(), batch_id: "original-frozen-batch".into() };
        let intent = agent::BrowserHandoffIntent { intent_id: "bhi:0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(),
            revision: 1, conversation_id: batch.conversation_id.clone(), session_id: "original-session".into(),
            canonical_session_id: "original-session".into(), tab_id: "original-tab".into(),
            state: agent::BrowserHandoffIntentState::Pending as i32,
            decision_owner: agent::BrowserHandoffDecisionOwner::ToolDecision as i32,
            source_tool_batch_id: batch.batch_id.clone(),
            source: Some(agent::BrowserHandoffSource { source: Some(agent::browser_handoff_source::Source::Active(
                agent::ActiveBrowserHandoffSource { turn_id: batch.turn_id.clone(), attempt_id: batch.attempt_id.clone() })) }),
            ..Default::default()
        };
        let saved = agent::BrowserSession { session_id: intent.session_id.clone(),
            conversation_id: intent.conversation_id.clone(), device_id: batch.device_id.clone(),
            status: agent::BrowserSessionStatus::Active as i32, lease: agent::BrowserControlLease::Agent as i32,
            tabs: vec![agent::BrowserTab { tab_id: intent.tab_id.clone(), generation: 1, ..Default::default() }],
            intent: Some(intent), ..Default::default() };
        let mut admission = super::BrowserAdmission { last_batch: Some(batch.clone()), ..Default::default() };
        admission.observe_intent("original-session", &scope, &batch.device_id, &saved, 0, false).unwrap();
        (admission, saved, batch)
    }

    #[test]
    fn pending_allows_only_original_signed_frozen_siblings() {
        let (admission, _, batch) = pending_fixture();
        assert!(admission.validate_batch(&batch).is_ok());
        assert!(!admission.human_input_confirmed());
        for changed in ["station", "epoch", "device", "conversation", "turn", "attempt", "batch"] {
            let mut foreign = batch.clone();
            match changed {
                "station" => foreign.scope.station_peer_id = "another-station".into(),
                "epoch" => foreign.scope.lifecycle_generation += 1,
                "device" => foreign.device_id = "another-device".into(),
                "conversation" => foreign.conversation_id = "another-conversation".into(),
                "turn" => foreign.turn_id = "another-turn".into(),
                "attempt" => foreign.attempt_id = "another-attempt".into(),
                _ => foreign.batch_id = "successor-batch".into(),
            }
            assert_eq!(admission.validate_batch(&foreign).unwrap_err().code, "BROWSER_HANDOFF_PENDING", "{changed}");
        }
    }

    #[test]
    fn provider_in_flight_cannot_reuse_the_last_batch() {
        let (mut admission, mut saved, batch) = pending_fixture();
        admission.pending = None;
        saved.intent.as_mut().unwrap().source_tool_batch_id.clear();
        admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, false).unwrap();
        assert!(admission.validate_batch(&batch).is_err());
        assert!(admission.pending.as_ref().unwrap().frozen_batch.is_none());
        saved.intent.as_mut().unwrap().source_tool_batch_id = "actual-provider-result-batch".into();
        saved.intent.as_mut().unwrap().revision += 1;
        admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, false).unwrap();
        let mut incoming = batch.clone();
        incoming.batch_id = "actual-provider-result-batch".into();
        assert!(admission.validate_batch(&incoming).is_ok());
        assert!(admission.validate_batch(&batch).is_err());
        saved.intent.as_mut().unwrap().source_tool_batch_id = batch.batch_id;
        saved.intent.as_mut().unwrap().revision += 1;
        assert!(admission.observe_intent("original-session", &incoming.scope, &incoming.device_id, &saved, 0, false).is_err());
    }

    #[test]
    fn station_bound_batch_accepts_original_signed_members_without_local_history() {
        let (_, saved, batch) = pending_fixture();
        let mut admission = super::BrowserAdmission::default();
        admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, false).unwrap();
        let request = crate::model::agent::v1::ClientCapabilityRequest {
            target_device_id: batch.device_id.clone(), conversation_id: batch.conversation_id.clone(),
            turn_id: batch.turn_id.clone(), attempt_id: batch.attempt_id.clone(), tool_batch_id: batch.batch_id.clone(),
            execution_claim_id: "original-claim".into(), fencing_token: 1, ..Default::default()
        };
        let signed = super::BrowserBatchIdentity::from_dispatch(&batch.scope, &request).unwrap();
        assert!(admission.validate_batch(&signed).is_ok());
        let mut unsigned = request;
        unsigned.execution_claim_id.clear();
        assert!(super::BrowserBatchIdentity::from_dispatch(&batch.scope, &unsigned).is_err());
    }

    #[test]
    fn transfer_gate_is_published_before_long_mutex_and_survives_cancelled_wait() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let (admission, _, batch) = pending_fixture();
            let admission = std::sync::Arc::new(std::sync::Mutex::new(admission));
            let control = std::sync::Arc::new(tokio::sync::Mutex::new(()));
            let original = control.clone().lock_owned().await;
            let transfer = super::BrowserTransferIdentity { expected_version: 0, receipt_version: 1,
                request_id: "original-question".into(), tab_id: "original-tab".into(), return_to_agent: false };
            let waiting = {
                let admission = admission.clone();
                let control = control.clone();
                tokio::spawn(async move {
                    admission.lock().unwrap().begin_transfer(transfer).unwrap();
                    let _guard = control.lock_owned().await;
                })
            };
            tokio::task::yield_now().await;
            assert_eq!(admission.lock().unwrap().validate_batch(&batch).unwrap_err().code,
                "BROWSER_CONTROL_TRANSFER_UNCONFIRMED");
            assert!(!admission.lock().unwrap().human_input_confirmed());
            waiting.abort();
            assert!(waiting.await.unwrap_err().is_cancelled());
            drop(original);
            assert!(admission.lock().unwrap().transfer.is_some());
            assert!(admission.lock().unwrap().validate_batch(&batch).is_err());
        });
    }

    #[test]
    fn unresolved_transfer_requires_the_same_action_tab_and_versions() {
        let (mut admission, _, _) = pending_fixture();
        let original = super::BrowserTransferIdentity { expected_version: 2, receipt_version: 3,
            request_id: "original-question".into(), tab_id: "original-tab".into(), return_to_agent: true };
        admission.begin_transfer(original.clone()).unwrap();
        admission.begin_transfer(original.clone()).unwrap();
        for changed in ["expected", "receipt", "question", "tab", "action"] {
            let mut conflicting = original.clone();
            match changed {
                "expected" => conflicting.expected_version += 1,
                "receipt" => conflicting.receipt_version += 1,
                "question" => conflicting.request_id = "another-question".into(),
                "tab" => conflicting.tab_id = "another-tab".into(),
                _ => conflicting.return_to_agent = false,
            }
            assert!(admission.begin_transfer(conflicting).is_err(), "{changed}");
            assert_eq!(admission.transfer.as_ref(), Some(&original));
        }
    }

    #[test]
    fn intent_reconciliation_rejects_missing_regressed_and_foreign_readback() {
        let (mut admission, saved, batch) = pending_fixture();
        for changed in ["missing", "revision", "payload", "epoch", "device", "conversation", "canonical"] {
            let mut wrong = saved.clone();
            let mut scope = batch.scope.clone();
            match changed {
                "missing" => wrong.intent = None,
                "revision" => wrong.intent.as_mut().unwrap().revision = 0,
                "payload" => wrong.intent.as_mut().unwrap().payload_hash = "changed".into(),
                "epoch" => scope.lifecycle_generation += 1,
                "device" => wrong.device_id = "foreign-device".into(),
                "conversation" => wrong.conversation_id = "another-topic".into(),
                _ => wrong.intent.as_mut().unwrap().canonical_session_id = "another-session".into(),
            }
            assert!(admission.observe_intent("original-session", &scope, &batch.device_id, &wrong, 0, false).is_err(), "{changed}");
            assert!(admission.pending.is_some());
            assert!(!admission.human_input_confirmed());
        }
    }

    #[test]
    fn materialized_and_unknown_intents_do_not_admit_original_siblings() {
        use crate::model::agent::v1::BrowserHandoffIntentState as State;
        for state in [State::Waiting, State::Human, State::ReturnConfirmationPending, State::ReturnedButUndecided, State::ReconciliationRequired] {
            let (mut admission, mut saved, batch) = pending_fixture();
            saved.intent.as_mut().unwrap().state = state as i32;
            saved.intent.as_mut().unwrap().revision += 1;
            admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, false).unwrap();
            assert!(admission.validate_batch(&batch).is_err(), "{state:?}");
        }
    }

    #[test]
    fn closure_cannot_release_unknown_or_unconfirmed_native_control() {
        use crate::model::agent::v1 as agent;
        for unknown in [false, true] {
            let (mut admission, mut saved, batch) = pending_fixture();
            let mut closed = saved.intent.take().unwrap();
            closed.state = agent::BrowserHandoffIntentState::Closed as i32;
            closed.revision += 1;
            saved.intent_receipts = vec![closed];
            if unknown { saved.status = agent::BrowserSessionStatus::Unknown as i32; }
            admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, false).unwrap();
            assert_eq!(admission.pending.is_some(), unknown);
        }
        let (mut admission, mut saved, batch) = pending_fixture();
        saved.intent.as_mut().unwrap().state = agent::BrowserHandoffIntentState::Closed as i32;
        saved.intent.as_mut().unwrap().revision += 1;
        saved.lease = agent::BrowserControlLease::Human as i32;
        admission.observe_intent("original-session", &batch.scope, &batch.device_id, &saved, 0, true).unwrap();
        assert!(admission.pending.is_some());
        assert!(!admission.human_input_confirmed());
    }

    #[test]
    fn exact_control_confirmation_rejects_changed_receipts_and_scope() {
        use crate::model::agent::v1 as agent;
        let (mut admission, mut saved, batch) = pending_fixture();
        let pending = admission.pending.as_mut().unwrap();
        let original = pending.intent.as_ref().unwrap().clone();
        let control = agent::UpdateBrowserSessionRequest { session_id: saved.session_id.clone(), control_action: "return".into(),
            handoff_request_id: "original-question".into(), tab_id: original.tab_id.clone(),
            handoff_intent_id: original.intent_id.clone(), expected_intent_revision: 2, expected_lease_version: 1, ..Default::default() };
        let intent = saved.intent.as_mut().unwrap();
        intent.revision = 3;
        intent.state = agent::BrowserHandoffIntentState::ReturnConfirmationPending as i32;
        intent.question_tool_call_id = "original-question".into();
        intent.approval_id = "original-approval".into();
        intent.tab_generation = 8;
        pending.intent = Some(intent.clone());
        pending.control_request = Some(control);
        pending.applied_tab_generation = Some(8);
        admission.transfer = Some(super::BrowserTransferIdentity { expected_version: 1, receipt_version: 2,
            request_id: "original-question".into(), tab_id: original.tab_id.clone(), return_to_agent: true });
        let request = agent::ConfirmBrowserHandoffControlRequest {
            conversation_id: saved.conversation_id.clone(), source_session_id: saved.session_id.clone(), session_id: saved.session_id.clone(),
            intent_id: original.intent_id.clone(), tab_id: original.tab_id.clone(), expected_intent_revision: 3, lease_version: 2,
            decision_owner: agent::BrowserHandoffDecisionOwner::ToolDecision as i32, handoff_request_id: "original-question".into(),
            action: "return".into(), tab_generation: 8, ..Default::default() };
        assert!(super::validate_confirmation_request(&admission, &batch.scope, &batch.device_id, &request).is_ok());
        saved.lease_version = 2;
        saved.tabs[0].generation = 8;
        saved.intent.as_mut().unwrap().state = agent::BrowserHandoffIntentState::ReturnedButUndecided as i32;
        saved.intent.as_mut().unwrap().revision = 4;
        saved.intent.as_mut().unwrap().confirmed_lease_version = 2;
        let response = agent::ConfirmBrowserHandoffControlResponse { intent: saved.intent.clone(), session: Some(saved), ..Default::default() };
        assert!(super::validate_confirmation_response(&request, &batch.device_id, &response).is_ok());
        assert!(super::validate_confirmed_intent_identity(admission.pending.as_ref().unwrap(), response.intent.as_ref().unwrap()).is_ok());
        for changed in ["payload", "source", "question", "approval", "runtime", "batch", "callback"] {
            let mut wrong = response.intent.as_ref().unwrap().clone();
            match changed {
                "payload" => wrong.payload_hash = "different-original-payload".into(),
                "source" => wrong.source = None,
                "question" => wrong.question_tool_call_id = "another-question".into(),
                "approval" => wrong.approval_id = "another-approval".into(),
                "runtime" => wrong.runtime_snapshot_hash = "another-runtime".into(),
                "batch" => wrong.source_tool_batch_id = "another-frozen-batch".into(),
                _ => wrong.native_callback_id = "another-callback".into(),
            }
            assert!(super::validate_confirmed_intent_identity(admission.pending.as_ref().unwrap(), &wrong).is_err(), "{changed}");
        }
        for changed in ["intent", "revision", "lease", "generation", "owner", "session", "state", "device"] {
            let mut wrong = response.clone();
            match changed {
                "intent" => wrong.intent.as_mut().unwrap().intent_id = "another-intent".into(),
                "revision" => wrong.intent.as_mut().unwrap().revision += 1,
                "lease" => wrong.session.as_mut().unwrap().lease_version += 1,
                "generation" => wrong.session.as_mut().unwrap().tabs[0].generation += 1,
                "owner" => wrong.intent.as_mut().unwrap().decision_owner = agent::BrowserHandoffDecisionOwner::RetainedBrowser as i32,
                "session" => wrong.session.as_mut().unwrap().session_id = "foreign-session".into(),
                "state" => wrong.intent.as_mut().unwrap().state = agent::BrowserHandoffIntentState::Closed as i32,
                _ => wrong.session.as_mut().unwrap().device_id = "foreign-device".into(),
            }
            assert!(super::validate_confirmation_response(&request, &batch.device_id, &wrong).is_err(), "{changed}");
        }
        let mut foreign = batch.scope.clone();
        foreign.lifecycle_generation += 1;
        assert!(super::validate_confirmation_request(&admission, &foreign, &batch.device_id, &request).is_err());
    }

    #[test]
    fn fresh_screenshot_and_human_lease_rules_remain_independent_of_pending() {
        assert_eq!(super::validate_agent_control(false, 2, 2, true, true).unwrap_err().code, "BROWSER_FRESH_SCREENSHOT_REQUIRED");
        assert!(super::validate_agent_control(false, 2, 2, true, false).is_ok());
        assert_eq!(super::validate_agent_control(false, 2, 1, false, false).unwrap_err().code, "BROWSER_CONTROL_LEASE_STALE");
        assert_eq!(super::validate_agent_control(true, 2, 2, false, false).unwrap_err().code, "BROWSER_HUMAN_TAKEOVER_HELD");
    }

    #[test]
    fn unknown_execution_blocks_direct_mutations_but_allows_observation_and_explicit_recovery() {
        for mutation in [false, true] {
            for recovery in [false, true] {
                let result = super::validate_execution_state(true, mutation, recovery);
                assert_eq!(result.is_err(), mutation && !recovery);
                if let Err(error) = result { assert_eq!(error.code, "BROWSER_STOP_UNCONFIRMED"); }
            }
        }
        assert!(super::validate_execution_state(false, true, false).is_ok());
    }

    #[test]
    fn ref_parsing_roundtrip_uses_generation_prefix() {
        let valid = parse_ref(7, "g7-e12");
        assert!(valid.is_ok());
        let stale = parse_ref(7, "g6-e12");
        assert!(stale.is_err());
        assert_eq!(stale.unwrap_err().code, "BROWSER_SNAPSHOT_REF_STALE");
        assert!(parse_ref(7, "not-a-ref").is_err());
        for malformed in ["g7-e", "g7-e1\"]", "g7-e1-other", "g7-ex"] {
            assert!(parse_ref(7, malformed).is_err(), "accepted malformed reference {malformed}");
        }
    }

    #[test]
    fn action_script_never_interpolates_page_content_as_code() {
        let script = super::element_action_js("e3", "el.click();");
        assert!(script.contains(r#"[data-pt-bref="e3"]"#));
        assert!(!script.contains("</script>"));
    }

    #[test]
    fn headless_flag_is_opt_in_only() {
        assert!(!super::headless_mode_from_env(None));
        assert!(!super::headless_mode_from_env(Some("0")));
        assert!(!super::headless_mode_from_env(Some("false")));
        assert!(super::headless_mode_from_env(Some("1")));
        assert!(super::headless_mode_from_env(Some(" true ")));
        assert!(super::headless_mode_from_env(Some("yes")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn standard_candidates_include_system_chrome_bundle() {
        let candidates = super::standard_install_candidates();
        assert!(candidates.iter().any(|path| {
            path.starts_with("/Applications")
                && path
                    .to_string_lossy()
                    .ends_with("Google Chrome.app/Contents/MacOS/Google Chrome")
        }));
        // User-level Applications root is also probed.
        assert!(candidates.iter().any(|path| {
            path.to_string_lossy().contains("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        }));
    }

    #[test]
    fn resolver_prefers_existing_forced_binary() {
        let unique = format!(
            "peers-browser-bin-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let forced = std::env::temp_dir().join(unique);
        std::fs::write(&forced, b"fake chrome").unwrap();
        let resolved = super::resolve_host_path_inputs(
            Some(forced.to_str().unwrap()),
            Some(std::ffi::OsStr::new("")),
        );
        assert_eq!(resolved.as_deref(), Some(forced.as_path()));
        let _ = std::fs::remove_file(&forced);
    }

    #[test]
    fn path_lookup_finds_named_executable_in_path_dir() {
        let dir = std::env::temp_dir().join(format!(
            "peers-browser-path-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let chrome = dir.join("chrome");
        std::fs::write(&chrome, b"fake").unwrap();
        let path_var = std::env::join_paths([&dir]).unwrap();
        let found = super::which_candidate_in(Some(path_var.as_os_str()), super::HOST_CANDIDATES);
        assert_eq!(found.as_deref(), Some(chrome.as_path()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
