use super::ComputerUseSnapshot;
use crate::state::AppState;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const PREFIX: &str = "computer-use-";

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

/// A second renderer borrows the original identity; it owns no Agent runtime.
/// Automatic appearance never activates it. Hide is kept until explicit Open.
pub(super) fn open(
    app: &tauri::AppHandle,
    actor_ptid: &str,
    snapshot: &ComputerUseSnapshot,
    explicit: bool,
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
        if !explicit {
            return Ok(());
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
            .title("Computer use")
            .inner_size(360.0, 232.0)
            .resizable(false)
            .decorations(false)
            .shadow(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(explicit)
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
                    let _ = hidden.hide();
                }
            } else if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(state) = event_app.try_state::<Arc<AppState>>() {
                    state.sessions.unbind(hidden.label());
                }
            }
        });
        window
    };
    window.show().map_err(|error| error.to_string())?;
    if explicit {
        window
            .set_focusable(true)
            .map_err(|error| error.to_string())?;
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
        let state = app.state::<Arc<AppState>>();
        let source = source_session(app, actor_ptid)?;
        let binding = state
            .sessions
            .get(window.label())
            .ok_or("COMPUTER_WINDOW_IDENTITY_MISSING")?;
        if binding.actor.ptid != actor_ptid || binding.activation_id != source.activation_id {
            return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
        }
        window
            .set_focusable(true)
            .map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        return window.set_focus().map_err(|error| error.to_string());
    }
    let snapshot = super::snapshots(actor_ptid)?
        .into_iter()
        .find(|snapshot| snapshot.session_ref == session_ref)
        .ok_or("COMPUTER_SESSION_NOT_FOUND")?;
    open(app, actor_ptid, &snapshot, true)
}

pub(crate) fn hide(window: &tauri::Window) -> Result<(), String> {
    if !window.label().starts_with(PREFIX) {
        return Err("COMPUTER_CONTROL_WINDOW_REQUIRED".into());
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
    if let Ok(label) = label(&snapshot.session_ref) {
        if app
            .get_webview_window(&label)
            .is_some_and(|window| !window.is_visible().unwrap_or(true))
        {
            release(app, &snapshot.session_ref);
        }
    }
}

pub(super) fn release(app: &tauri::AppHandle, session_ref: &str) {
    if let Ok(label) = label(session_ref) {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.destroy();
        }
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            state.sessions.unbind(&label);
        }
    }
}
