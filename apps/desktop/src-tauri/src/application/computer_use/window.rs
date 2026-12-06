use super::{tools::NativeWindow, window_target, ComputerUseSnapshot};
use crate::state::AppState;
use crate::application::tools::shell_process::ExecutionControl;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const PREFIX: &str = "computer-use-";

// Native UI facts only. The existing ComputerSession remains the authority for
// tool admission, actor/Turn identity, pause, stop and resource retirement.
struct Attachment {
    target: NativeWindow,
    expanded: bool,
    hidden: bool,
    revision: u64,
    target_revision: u64,
    intent: Option<u64>,
    menu_above: bool,
    retiring: bool,
    retirement_retrying: bool,
}

#[derive(Clone, Copy, serde::Serialize)]
pub(crate) struct Presentation {
    revision: u64,
    expanded: bool,
    intent: Option<u64>,
    menu_above: bool,
}

pub(super) fn on_main<T: Send + 'static>(
    action: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let action = move || native_pool(action);
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        let mut result = None;
        dispatch2::DispatchQueue::main().exec_sync(|| { result = Some(action()); });
        return result.expect("main-queue action completed");
    }
    action()
}

fn native_pool<T>(action: impl FnOnce() -> T) -> T {
    #[cfg(target_os = "macos")]
    { objc2::rc::autoreleasepool(|_| action()) }
    #[cfg(not(target_os = "macos"))]
    { action() }
}
type Attachments = Mutex<HashMap<String, Arc<Mutex<Attachment>>>>;
static ATTACHMENTS: OnceLock<Attachments> = OnceLock::new();
fn attachments() -> &'static Attachments {
    ATTACHMENTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn label(session_ref: &str) -> Result<String, String> {
    if !session_ref.starts_with("computer_")
        || !session_ref
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        return Err("COMPUTER_SESSION_REFERENCE_INVALID".into());
    }
    Ok(format!("{PREFIX}{session_ref}"))
}

pub(super) fn exists(app: &tauri::AppHandle, session_ref: &str) -> bool {
    label(session_ref)
        .ok()
        .is_some_and(|label| app.get_webview_window(&label).is_some())
}

pub(crate) fn project_snapshot(app: &tauri::AppHandle, snapshot: &ComputerUseSnapshot) -> serde_json::Value {
    let mut value = serde_json::json!(snapshot);
    value["wrapperAvailable"] = serde_json::json!(wrapper_available(app, &snapshot.session_ref));
    value
}

fn wrapper_available(app: &tauri::AppHandle, session_ref: &str) -> bool {
    cfg!(target_os = "macos") && exists(app, session_ref)
        && label(session_ref).ok().is_some_and(|label| {
            attachments().lock().ok().and_then(|registry| registry.get(&label).cloned())
                .is_some_and(|attachment| attachment.lock().is_ok_and(|value| !value.retiring))
        })
}

pub(crate) fn source_session(
    app: &tauri::AppHandle,
    actor_ptid: &str,
) -> Result<crate::domain::identity::ActiveSession, String> {
    let state = app.state::<Arc<AppState>>();
    state
        .sessions
        .snapshot_all()
        .into_iter()
        .find(|session| {
            session.actor.ptid == actor_ptid && !session.window_label.starts_with(PREFIX)
        })
        .ok_or_else(|| "COMPUTER_ORIGINAL_WINDOW_UNAVAILABLE".into())
}

/// Borrow the original identity and attach only to the admitted exact target.
/// Automatic appearance never activates it. Hide is kept until explicit Open.
pub(super) fn attach(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    snapshot: &ComputerUseSnapshot,
    target: &NativeWindow,
    control: Arc<ExecutionControl>,
    stopping: Arc<AtomicBool>,
) -> Result<(), String> {
    // Window tools remain supported where a native attachment adapter has
    // not yet been equipped. Their controls stay in the original task.
    if !cfg!(target_os = "macos") {
        return Ok(());
    }
    let app = app.clone();
    let actor_ptid = actor_ptid.to_owned();
    let snapshot = snapshot.clone();
    let target = target.clone();
    let queued_control = control.clone();
    let queued_stopping = stopping.clone();
    let action = move || native_pool(|| {
        check_placement_control(&queued_control, &queued_stopping)?;
        let result = attach_on_main(&app, &actor_ptid, &snapshot, &target);
        if let Err(error) = check_placement_control(&queued_control, &queued_stopping) {
            release(&app, &snapshot.session_ref);
            return Err(error);
        }
        result
    });
    #[cfg(target_os = "macos")]
    if objc2::MainThreadMarker::new().is_none() {
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        dispatch2::DispatchQueue::main().exec_async(move || { let _ = send.send(action()); });
        // Shutdown can join this execution while AppKit is still on ExitRequested.
        // Cancellation releases the wait, and the queued action refuses late UI.
        return wait_placement_result(&receive, &control, &stopping);
    }
    action()
}

fn check_placement_control(control: &ExecutionControl, stopping: &AtomicBool) -> Result<(), String> {
    if stopping.load(Ordering::Acquire) || control.cancelled.load(Ordering::Acquire) {
        return Err("CLIENT_CAPABILITY_EXECUTION_STOPPED".into());
    }
    control.remaining_execution_budget().map(|_| ())
}

fn wait_placement_result(
    receive: &std::sync::mpsc::Receiver<Result<(), String>>,
    control: &ExecutionControl,
    stopping: &AtomicBool,
) -> Result<(), String> {
    loop {
        check_placement_control(control, stopping)?;
        match receive.recv_timeout(control.remaining_execution_budget()?.min(Duration::from_millis(25))) {
            Ok(result) => return result,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err("COMPUTER_WINDOW_PLACEMENT_INTERRUPTED".into());
            }
        }
    }
}

fn attach_on_main(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    snapshot: &ComputerUseSnapshot,
    target: &NativeWindow,
) -> Result<(), String> {
    let label = label(&snapshot.session_ref)?;
    let source = source_session(app, actor_ptid)?;
    let state = app.state::<Arc<AppState>>();
    let window = if let Some(window) = app.get_webview_window(&label) {
        let binding = state
            .sessions
            .get(&label)
            .ok_or("COMPUTER_WINDOW_IDENTITY_MISSING")?;
        if binding.actor.ptid != actor_ptid || binding.activation_id != source.activation_id {
            return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
        }
        window
    } else {
        if state
            .sessions
            .snapshot_all()
            .iter()
            .filter(|session| {
                session.actor.ptid == actor_ptid && session.window_label.starts_with(PREFIX)
                    && !session.window_label.starts_with(super::mirror::PREFIX)
            })
            .count()
            >= 4
        {
            return Err("COMPUTER_CONTROL_LIMIT: close a finished control window first".into());
        }
        let url = format!(
            "index.html?surface=computer-use&session={}",
            snapshot.session_ref
        );
        let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(PathBuf::from(url)))
            .title("Computer Use")
            .inner_size(window_target::COLLAPSED.0, window_target::COLLAPSED.1)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .shadow(false)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .accept_first_mouse(true)
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?;
        let mut binding = source;
        binding.window_label = label.clone();
        state.sessions.bind(binding);
        let hidden = window.clone();
        let event_app = app.clone();
        let event_actor = actor_ptid.to_string();
        let event_ref = snapshot.session_ref.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let pending = super::snapshots(&event_actor).map_or(true, |snapshots| {
                    snapshots
                        .iter()
                        .any(|snapshot| snapshot.session_ref == event_ref)
                });
                if pending {
                    api.prevent_close();
                    let _ = hide(&hidden.as_ref().window());
                }
            } else if matches!(event, tauri::WindowEvent::Focused(false)) {
                let _ = set_expanded(&event_app, &event_actor, &hidden.as_ref().window(), false, None, None);
            } else if matches!(event, tauri::WindowEvent::Destroyed) {
                tracing::info!(label = %hidden.label(), desktop_pid = std::process::id(),
                    "computer wrapper destruction acknowledged");
                if let Ok(mut attachments) = attachments().lock() {
                    attachments.remove(hidden.label());
                }
                if let Some(state) = event_app.try_state::<Arc<AppState>>() {
                    state.sessions.unbind(hidden.label());
                }
                finish_native_retirement();
            }
        });
        window
    };
    let (attachment, created, target_changed) = {
        let mut registry = attachments().lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
        if let Some(attachment) = registry.get(&label) {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            if value.retiring {
                return Err("COMPUTER_CONTROL_WINDOW_RETIRING".into());
            }
            let target_changed = value.target.window_id != target.window_id || value.target.pid != target.pid;
            if target_changed {
                value.expanded = false;
                value.revision += 1;
                value.target_revision += 1;
                value.intent = None;
            }
            value.target = target.clone();
            (attachment.clone(), false, target_changed)
        } else {
            let value = Arc::new(Mutex::new(Attachment {
                target: target.clone(), expanded: false, hidden: false, revision: 0, intent: None,
                target_revision: 0,
                menu_above: false, retiring: false, retirement_retrying: false,
            }));
            registry.insert(label.clone(), value.clone());
            (value, true, false)
        }
    };
    if target_changed {
        super::mirror::invalidate(app, &snapshot.session_ref, "COMPUTER_TARGET_CHANGED");
    }
    if let Err(error) = refresh(&window, &attachment) {
        release(app, &snapshot.session_ref);
        return Err(error);
    }
    if let Some(value) = presentation(&window.as_ref().window()) {
        publish_presentation(&window, value);
    }
    if created {
        let weak = Arc::downgrade(&attachment);
        let tracking_app = app.clone();
        let tracker = std::thread::Builder::new().name("computer-use-wrapper".into()).spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(120));
                let Some(attachment) = weak.upgrade() else { break };
                if attachment.lock().map_or(true, |value| value.retiring) { break; }
                let Some(window) = tracking_app.get_webview_window(&label) else { break };
                let _ = refresh(&window, &attachment);
                crate::application::tray::sync_computer_use(&tracking_app);
            }
        });
        if let Err(error) = tracker {
            release(app, &snapshot.session_ref);
            return Err(error.to_string());
        }
    }
    publish(app, actor_ptid, serde_json::json!({ "local": snapshot }));
    Ok(())
}

/// Resolve only the original, actor-bound attachment; views cannot choose a PID.
pub(super) fn observation_target(
    app: &tauri::AppHandle, actor_ptid: &str, session_ref: &str,
) -> Result<(NativeWindow, u64), String> {
    let window = app.get_webview_window(&label(session_ref)?)
        .ok_or("COMPUTER_WINDOW_TARGET_REQUIRED")?;
    let attachment = owned_attachment(app, actor_ptid, &window.as_ref().window())?;
    let value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
    if value.retiring { return Err("COMPUTER_SESSION_STOPPED".into()); }
    Ok((value.target.clone(), value.target_revision))
}

/// Target revisions and local-frame publication share one ordering boundary.
pub(super) fn with_target_revision<T>(
    app: &tauri::AppHandle, actor: &str, session_ref: &str, revision: u64,
    publish: impl FnOnce() -> T,
) -> Result<T, String> {
    let window = app.get_webview_window(&label(session_ref)?).ok_or("COMPUTER_WINDOW_TARGET_REQUIRED")?;
    let attachment = owned_attachment(app, actor, &window.as_ref().window())?;
    let value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
    if value.retiring || value.target_revision != revision { return Err("COMPUTER_TARGET_CHANGED".into()); }
    Ok(publish())
}

fn refresh(window: &tauri::WebviewWindow, attachment: &Arc<Mutex<Attachment>>) -> Result<(), String> {
    let window = window.clone();
    let attachment = attachment.clone();
    on_main(move || {
        let (target, expanded, hidden) = {
            let value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            (value.target.clone(), value.expanded, value.hidden || value.retiring)
        };
        // AppKit ordering can deliver a focus event immediately. That event
        // re-enters this owner, so no registry/state lock may cross placement.
        let menu_above = window_target::place(&window, &target, expanded, hidden)?;
        let changed = {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            if value.menu_above == menu_above { false } else {
                value.menu_above = menu_above;
                value.revision += 1;
                true
            }
        };
        if changed {
            if let Some(value) = presentation(&window.as_ref().window()) {
                publish_presentation(&window, value);
            }
        }
        Ok(())
    })
}

pub(crate) fn presentation(window: &tauri::Window) -> Option<Presentation> {
    let registry = attachments().lock().ok()?;
    let value = registry.get(window.label())?.lock().ok()?;
    Some(Presentation { revision: value.revision, expanded: value.expanded, intent: value.intent,
        menu_above: value.menu_above })
}

fn publish_presentation(window: &tauri::WebviewWindow, value: Presentation) {
    let _ = window.app_handle().emit_to(window.label(), "computer-use:presentation", value);
}
fn owned_attachment(
    app: &tauri::AppHandle, actor_ptid: &str, window: &tauri::Window,
) -> Result<Arc<Mutex<Attachment>>, String> {
    let source = source_session(app, actor_ptid)?;
    let state = app.state::<Arc<AppState>>();
    let binding = state.sessions.get(window.label()).ok_or("COMPUTER_WINDOW_IDENTITY_MISSING")?;
    if !window.label().starts_with(PREFIX)
        || binding.actor.ptid != actor_ptid || binding.activation_id != source.activation_id
    {
        return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
    }
    attachments().lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?
        .get(window.label()).cloned().ok_or("COMPUTER_WINDOW_TARGET_REQUIRED".into())
}

/// A non-focusable window can still retain its previous WebKit responder.
/// Release only this controller; AppKit chooses the next key window.
fn release_keyboard_focus(window: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindow;
        let native = window.ns_window().map_err(|error| error.to_string())?;
        // Called on the main queue while Tauri owns this live NSWindow.
        let native = unsafe { &*(native as *const NSWindow) };
        if !native.makeFirstResponder(None) {
            return Err("COMPUTER_CONTROL_FOCUS_RELEASE_FAILED".into());
        }
        if native.isKeyWindow() {
            native.orderOut(None);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

fn focus_control(window: &tauri::WebviewWindow) -> Result<(), String> {
    tauri::Webview::set_focus(window.as_ref()).map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

pub(crate) fn set_expanded(
    app: &tauri::AppHandle, actor_ptid: &str, window: &tauri::Window, expanded: bool,
    expected_revision: Option<u64>,
    intent: Option<u64>,
) -> Result<Presentation, String> {
    let attachment = owned_attachment(app, actor_ptid, window)?;
    let window = app.get_webview_window(window.label()).ok_or("COMPUTER_CONTROL_WINDOW_REQUIRED")?;
    on_main(move || {
        let effective;
        {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            if value.retiring { return Err("COMPUTER_CONTROL_WINDOW_RETIRING".into()); }
            if expected_revision.is_some_and(|revision| revision != value.revision) {
                let current = Presentation { revision: value.revision, expanded: value.expanded, intent: value.intent,
                    menu_above: value.menu_above };
                drop(value);
                publish_presentation(&window, current);
                return Ok(current);
            }
            value.revision += 1;
            value.expanded = expanded && !value.hidden;
            value.intent = intent;
            effective = value.expanded;
        }
        let result = window.set_focusable(effective).map_err(|error| error.to_string())
            .and_then(|_| if effective { Ok(()) } else { release_keyboard_focus(&window) })
            .and_then(|_| refresh(&window, &attachment))
            .and_then(|_| if effective { focus_control(&window) }
                else { Ok(()) });
        if result.is_err() {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            value.expanded = false;
            value.revision += 1;
            drop(value);
            let _ = window.set_focusable(false);
            let _ = release_keyboard_focus(&window);
            let _ = refresh(&window, &attachment);
        }
        let current = presentation(&window.as_ref().window()).ok_or("COMPUTER_WINDOW_TARGET_REQUIRED")?;
        publish_presentation(&window, current);
        result.map(|_| current)
    })
}

pub(crate) fn reopen(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    session_ref: &str,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&label(session_ref)?) {
        let attachment = owned_attachment(app, actor_ptid, &window.as_ref().window())?;
        return on_main(move || {
            {
                let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
                if value.retiring { return Err("COMPUTER_CONTROL_WINDOW_RETIRING".into()); }
                value.hidden = false;
                value.expanded = false;
                value.revision += 1;
                value.intent = None;
            }
            window.set_focusable(true).map_err(|error| error.to_string())?;
            refresh(&window, &attachment)?;
            focus_control(&window)?;
            if let Some(value) = presentation(&window.as_ref().window()) {
                publish_presentation(&window, value);
            }
            Ok(())
        });
    }
    Err("COMPUTER_WINDOW_TARGET_REQUIRED".into())
}

pub(crate) fn hide(window: &tauri::Window) -> Result<(), String> {
    if !window.label().starts_with(PREFIX) {
        return Err("COMPUTER_CONTROL_WINDOW_REQUIRED".into());
    }
    let window = window.app_handle().get_webview_window(window.label())
        .ok_or("COMPUTER_CONTROL_WINDOW_REQUIRED")?;
    on_main(move || {
        if let Some(attachment) = attachments().lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?
            .get(window.label()).cloned()
        {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            value.hidden = true;
            value.expanded = false;
            value.revision += 1;
            value.intent = None;
        }
        window.set_focusable(false).map_err(|error| error.to_string())?;
        release_keyboard_focus(&window)?;
        window.hide().map_err(|error| error.to_string())?;
        if let Some(value) = presentation(&window.as_ref().window()) {
            publish_presentation(&window, value);
        }
        Ok(())
    })
}

pub(crate) fn return_to_task(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    window: &tauri::Window,
    conversation_id: &str,
) -> Result<(), String> {
    let source = source_session(app, actor_ptid)?;
    let original = app
        .get_webview_window(&source.window_label)
        .ok_or("COMPUTER_ORIGINAL_WINDOW_UNAVAILABLE")?;
    app.emit_to(
        original.label(),
        "computer-use:return",
        serde_json::json!({
            "conversationId": conversation_id,
        }),
    )
    .map_err(|error| error.to_string())?;
    let app = app.clone();
    let actor_ptid = actor_ptid.to_owned();
    let window = window.clone();
    // Keep this native show/focus/hide transition on the owner's main queue.
    on_main(move || {
        original.show().map_err(|error| error.to_string())?;
        original.set_focus().map_err(|error| error.to_string())?;
        let Some(session_ref) = window.label().strip_prefix(PREFIX) else { return Ok(()) };
        if let Some(session_ref) = window.label().strip_prefix(super::mirror::PREFIX) {
            super::mirror::hide(&app, session_ref)?;
            return Ok(());
        }
        hide(&window)?;
        if !super::snapshots(&actor_ptid)?
            .iter()
            .any(|snapshot| snapshot.session_ref == session_ref)
        {
            release(&app, session_ref);
        }
        Ok(())
    })
}

pub(crate) fn publish(app: &tauri::AppHandle, actor_ptid: &str, mut value: serde_json::Value) {
    if let Some(local) = value.get("local") {
        if !matches!(local.get("state").and_then(|v| v.as_str()), Some("ready" | "running" | "pausing" | "paused")) {
            if let Some(session_ref) = local.get("sessionRef").and_then(|v| v.as_str()) {
                super::mirror::invalidate(app, session_ref, "COMPUTER_SESSION_UNAVAILABLE");
            }
        }
    }
    if let Some(local) = value.get_mut("local") {
        if let Some(session_ref) = local.get("sessionRef").and_then(|value| value.as_str()) {
            let available = wrapper_available(app, session_ref);
            local["wrapperAvailable"] = serde_json::json!(available);
        }
    }
    crate::application::tray::sync_computer_use(app);
    let state = app.state::<Arc<AppState>>();
    for binding in state
        .sessions
        .snapshot_all()
        .into_iter()
        .filter(|session| session.actor.ptid == actor_ptid)
    {
        let _ = app.emit_to(&binding.window_label, "computer-use:status", value.clone());
    }
}

pub(super) fn publish_terminal(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    snapshot: &ComputerUseSnapshot,
) {
    publish(
        app,
        actor_ptid,
        serde_json::json!({ "local": snapshot, "taskSettled": true }),
    );
    release(app, &snapshot.session_ref);
}

pub(super) fn release(app: &tauri::AppHandle, session_ref: &str) {
    super::mirror::release(app, session_ref);
    if let Ok(label) = label(session_ref) {
        let attachment = attachments().lock().ok().and_then(|registry| registry.get(&label).cloned());
        if let Some(attachment) = &attachment {
            if let Ok(mut value) = attachment.lock() {
                value.retiring = true;
                value.hidden = true;
                tracing::info!(%label, target_pid = value.target.pid, target_window = value.target.window_id,
                    desktop_pid = std::process::id(), "computer wrapper retirement requested");
                if value.retirement_retrying { return; }
                value.retirement_retrying = true;
            }
        }
        if let Some(window) = app.get_webview_window(&label) {
            let recovery_attachment = attachment.clone();
            let recovery_label = label.clone();
            // Keep the exact attachment and borrowed identity until Destroyed.
            // Do not synchronously wait for AppKit during worker shutdown.
            let queued = app.run_on_main_thread(move || native_pool(|| {
                request_destruction(window, attachment, label);
            }));
            if let Err(error) = queued {
                tracing::error!(label = %recovery_label, %error,
                    "computer wrapper retirement could not enter main queue");
                if let Some(owner) = recovery_attachment {
                    if let Ok(mut value) = owner.lock() { value.retirement_retrying = false; }
                }
            }
        } else {
            if let Ok(mut registry) = attachments().lock() { registry.remove(&label); }
            if let Some(state) = app.try_state::<Arc<AppState>>() { state.sessions.unbind(&label); }
        }
    }
}

pub(super) fn destroy_view(window: tauri::WebviewWindow, label: String) {
    request_destruction(window, None, label);
}

fn request_destruction(
    window: tauri::WebviewWindow,
    attachment: Option<Arc<Mutex<Attachment>>>,
    label: String,
) {
    // Window destruction is asynchronous. Close the child through Tauri while
    // still inside the main-thread pool, before queueing the parent teardown.
    if let Err(error) = window.as_ref().close() {
        tracing::error!(%label, %error, "computer wrapper webview close failed");
    }
    // Enqueue success is not native destruction; failure keeps recovery ownership.
    match window.destroy() {
        Ok(()) => tracing::info!(%label, "computer wrapper destruction enqueued"),
        Err(error) => {
            tracing::error!(%label, %error, "computer wrapper destruction request failed");
            let retry_attachment = attachment.clone();
            let retry_label = label.clone();
            let retry = std::thread::Builder::new().name("computer-use-retire".into()).spawn(move || {
                let result = retry_destruction(|| window.destroy().map_err(|error| error.to_string()));
                if let Err(error) = result {
                    tracing::error!(label = %retry_label, %error, "computer wrapper destruction retries exhausted");
                    if let Some(owner) = retry_attachment {
                        if let Ok(mut value) = owner.lock() { value.retirement_retrying = false; }
                    }
                } else {
                    tracing::info!(label = %retry_label, "computer wrapper destruction retry enqueued");
                }
            });
            if let Err(error) = retry {
                tracing::error!(%label, %error, "computer wrapper destruction retry could not start");
                if let Some(owner) = attachment {
                    if let Ok(mut value) = owner.lock() { value.retirement_retrying = false; }
                }
            }
        }
    }
}

pub(super) fn finish_native_retirement() {
    #[cfg(target_os = "macos")]
    dispatch2::DispatchQueue::main().exec_async(|| native_pool(|| {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType};
        use objc2_foundation::NSPoint;
        // Let Tauri finish removing this window before AppKit returns from its
        // event wait and releases temporary references. A timer wake alone does
        // not return a native event. This event has no window or input target.
        let Some(main) = MainThreadMarker::new() else { return };
        let Some(event) = (unsafe {
            NSEvent::otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2(
                NSEventType::ApplicationDefined, NSPoint::new(0.0, 0.0),
                NSEventModifierFlags::empty(), 0.0, 0, None, 0, 0, 0,
            )
        }) else { return };
        NSApplication::sharedApplication(main).postEvent_atStart(&event, true);
    }));
}

fn retry_destruction(mut destroy: impl FnMut() -> Result<(), String>) -> Result<(), String> {
    let mut result = Ok(());
    for delay in [100, 200, 400] {
        std::thread::sleep(Duration::from_millis(delay));
        result = destroy();
        if result.is_ok() { break; }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_placement_wait_does_not_need_appkit_to_reply() {
        let (_send, receive) = std::sync::mpsc::sync_channel(1);
        let control = ExecutionControl::default();
        control.bind_execution_deadline(1_000, 0).unwrap();
        control.cancelled.store(true, Ordering::Release);
        assert_eq!(wait_placement_result(&receive, &control, &AtomicBool::new(false)).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_STOPPED");
    }

    #[test]
    fn late_placement_acknowledgement_cannot_extend_the_signed_deadline() {
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        send.send(Ok(())).unwrap();
        let control = ExecutionControl::default();
        control.bind_execution_deadline(0, 0).unwrap();
        assert_eq!(wait_placement_result(&receive, &control, &AtomicBool::new(false)).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
    }

    #[test]
    fn settled_session_refuses_queued_placement_even_with_a_live_execution() {
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        send.send(Ok(())).unwrap();
        let control = ExecutionControl::default();
        control.bind_execution_deadline(1_000, 0).unwrap();
        let stopping = Arc::new(AtomicBool::new(false));
        let queued = stopping.clone();
        stopping.store(true, Ordering::Release);
        assert_eq!(wait_placement_result(&receive, &control, &queued).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_STOPPED");
    }

    #[test]
    fn destruction_retry_stops_on_success_and_bounds_permanent_failure() {
        let mut attempts = 0;
        retry_destruction(|| {
            attempts += 1;
            if attempts == 2 { Ok(()) } else { Err("queue unavailable".into()) }
        }).unwrap();
        assert_eq!(attempts, 2);
        attempts = 0;
        assert_eq!(retry_destruction(|| {
            attempts += 1;
            Err("queue unavailable".into())
        }).unwrap_err(), "queue unavailable");
        assert_eq!(attempts, 3);
    }
}
