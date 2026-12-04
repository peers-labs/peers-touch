use super::{tools::NativeWindow, window_target, ComputerUseSnapshot};
use crate::state::AppState;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const PREFIX: &str = "computer-use-";

// Native UI facts only. The existing ComputerSession remains the authority for
// tool admission, actor/Turn identity, pause, stop and resource retirement.
struct Attachment {
    target: NativeWindow,
    expanded: bool,
    hidden: bool,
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

fn source_session(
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
                let _ = set_expanded(&event_app, &event_actor, &hidden.as_ref().window(), false);
                let _ = hidden.emit("computer-use:collapsed", ());
            } else if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Ok(mut attachments) = attachments().lock() {
                    attachments.remove(hidden.label());
                }
                if let Some(state) = event_app.try_state::<Arc<AppState>>() {
                    state.sessions.unbind(hidden.label());
                }
            }
        });
        window
    };
    let (attachment, created) = {
        let mut registry = attachments().lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
        if let Some(attachment) = registry.get(&label) {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            value.target = target.clone();
            (attachment.clone(), false)
        } else {
            let value = Arc::new(Mutex::new(Attachment {
                target: target.clone(), expanded: false, hidden: false,
            }));
            registry.insert(label.clone(), value.clone());
            (value, true)
        }
    };
    refresh(&window, &attachment)?;
    if created {
        let weak = Arc::downgrade(&attachment);
        let tracking_app = app.clone();
        std::thread::Builder::new().name("computer-use-wrapper".into()).spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(120));
                let Some(attachment) = weak.upgrade() else { break };
                let Some(window) = tracking_app.get_webview_window(&label) else { break };
                let _ = refresh(&window, &attachment);
            }
        }).map_err(|error| error.to_string())?;
    }
    publish(app, actor_ptid, serde_json::json!({ "local": snapshot }));
    Ok(())
}

fn refresh(window: &tauri::WebviewWindow, attachment: &Mutex<Attachment>) -> Result<(), String> {
    let (target, expanded, hidden) = {
        let value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
        (value.target.clone(), value.expanded, value.hidden)
    };
    window_target::place(window, &target, expanded, hidden)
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

pub(crate) fn set_expanded(
    app: &tauri::AppHandle, actor_ptid: &str, window: &tauri::Window, expanded: bool,
) -> Result<(), String> {
    let attachment = owned_attachment(app, actor_ptid, window)?;
    attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?.expanded = expanded;
    let window = app.get_webview_window(window.label()).ok_or("COMPUTER_CONTROL_WINDOW_REQUIRED")?;
    window.set_focusable(expanded).map_err(|error| error.to_string())?;
    refresh(&window, &attachment)?;
    if expanded {
        // The operator explicitly opened the menu; automatic attachment does
        // not enter this path.
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(crate) fn reopen(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    session_ref: &str,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&label(session_ref)?) {
        let attachment = owned_attachment(app, actor_ptid, &window.as_ref().window())?;
        {
            let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
            value.hidden = false;
            value.expanded = false;
        }
        window
            .set_focusable(true)
            .map_err(|error| error.to_string())?;
        refresh(&window, &attachment)?;
        return window.set_focus().map_err(|error| error.to_string());
    }
    Err("COMPUTER_WINDOW_TARGET_REQUIRED".into())
}

pub(crate) fn hide(window: &tauri::Window) -> Result<(), String> {
    if !window.label().starts_with(PREFIX) {
        return Err("COMPUTER_CONTROL_WINDOW_REQUIRED".into());
    }
    if let Some(attachment) = attachments().lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?
        .get(window.label()).cloned()
    {
        let mut value = attachment.lock().map_err(|_| "COMPUTER_WINDOW_LOCK_FAILED")?;
        value.hidden = true;
        value.expanded = false;
    }
    window.hide().map_err(|error| error.to_string())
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
    original.show().map_err(|error| error.to_string())?;
    original.set_focus().map_err(|error| error.to_string())?;
    hide(window)?;
    let session_ref = window
        .label()
        .strip_prefix(PREFIX)
        .ok_or("COMPUTER_CONTROL_WINDOW_REQUIRED")?;
    if !super::snapshots(actor_ptid)?
        .iter()
        .any(|snapshot| snapshot.session_ref == session_ref)
    {
        release(app, session_ref);
    }
    Ok(())
}

pub(crate) fn publish(app: &tauri::AppHandle, actor_ptid: &str, value: serde_json::Value) {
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
    if let Ok(label) = label(session_ref) {
        if let Ok(mut attachments) = attachments().lock() {
            attachments.remove(&label);
        }
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.destroy();
        }
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            state.sessions.unbind(&label);
        }
    }
}
