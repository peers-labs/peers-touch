//! Read-only, local pixels from an existing exact-window attachment.
//! No model, worker, input dispatch, tool receipt or session renewal.
use super::{tools::NativeWindow, window};
use crate::state::AppState;
use std::{collections::HashMap, path::PathBuf, sync::{Arc, Mutex, OnceLock}, time::Duration};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub(super) const PREFIX: &str = "computer-use-mirror-";
const EVENT: &str = "computer-use:frame";

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Frame {
    session_ref: String,
    sequence: u64,
    revision: u64,
    target_revision: u64,
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

struct View {
    revision: u64,
    visible: bool,
    retiring: bool,
    frame: Frame,
}
type Views = Mutex<HashMap<String, Arc<Mutex<View>>>>;
static VIEWS: OnceLock<Views> = OnceLock::new();
fn views() -> &'static Views { VIEWS.get_or_init(|| Mutex::new(HashMap::new())) }
fn label(session_ref: &str) -> Result<String, String> {
    if !session_ref.starts_with("computer_")
        || !session_ref.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("COMPUTER_SESSION_REFERENCE_INVALID".into());
    }
    Ok(format!("{PREFIX}{session_ref}"))
}

pub(crate) fn open(app: &tauri::AppHandle, actor: &str, session_ref: &str) -> Result<(), String> {
    if !cfg!(target_os = "macos") { return Err("COMPUTER_MIRROR_UNAVAILABLE".into()); }
    let owner = super::session_owner(actor, session_ref)?;
    if !owner.observation_allowed() { return Err("COMPUTER_SESSION_STOPPED".into()); }
    let (_, target_revision) = window::observation_target(app, actor, session_ref)?;
    let source = window::source_session(app, actor)?;
    let app = app.clone();
    let actor = actor.to_owned();
    let session_ref = session_ref.to_owned();
    window::on_main(move || {
        let current_source = window::source_session(&app, &actor)?;
        if current_source.activation_id != source.activation_id {
            return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
        }
        if !owner.observation_allowed() {
            return Err("COMPUTER_SESSION_STOPPED".into());
        }
        let label = label(&session_ref)?;
        let state = app.state::<Arc<AppState>>();
        let mut created = false;
        let window = if let Some(window) = app.get_webview_window(&label) {
            let binding = state.sessions.get(&label).ok_or("COMPUTER_WINDOW_IDENTITY_MISSING")?;
            if binding.actor.ptid != actor || binding.activation_id != source.activation_id {
                return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
            }
            window
        } else {
            created = true;
            let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(PathBuf::from(
                format!("index.html?surface=computer-use&view=mirror&session={session_ref}"),
            )))
                .title("Computer Use Mirror").inner_size(460.0, 420.0).resizable(false)
                .skip_taskbar(true).always_on_top(true).focused(false).visible(false);
            // Tauri's Visible style enables FullSizeContentView for devtools.
            // This mirror keeps a separate native title bar and content viewport.
            #[cfg(target_os = "macos")]
            let builder = builder.title_bar_style(tauri::TitleBarStyle::Transparent);
            let window = builder
                .build().map_err(|e| e.to_string())?;
            #[cfg(target_os = "macos")]
            {
                use objc2_app_kit::NSWindow;
                use objc2_foundation::NSSize;
                let handle = window.ns_window().map_err(|e| e.to_string())?;
                // Keep the opaque native title bar while sizing its completed
                // content view. AppKit supplies the actual decoration extent.
                let native = unsafe { &*(handle as *const NSWindow) };
                let before = native.frame();
                let content_before = native.contentRectForFrameRect(before);
                native.setTitlebarAppearsTransparent(false);
                native.setContentSize(NSSize::new(460.0, 420.0));
                tracing::info!(?before, ?content_before, after = ?native.frame(),
                    content_after = ?native.contentRectForFrameRect(native.frame()),
                    content_layout = ?native.contentLayoutRect(),
                    "computer-use mirror content sizing");
            }
            let mut binding = source;
            binding.window_label = label.clone();
            state.sessions.bind(binding);
            let event_app = app.clone();
            let event_ref = session_ref.clone();
            let event_label = label.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let retiring = views().lock().ok().and_then(|v| v.get(&event_label).cloned())
                        .is_none_or(|v| v.lock().map_or(true, |v| v.retiring));
                    if !retiring {
                        api.prevent_close();
                        let _ = hide(&event_app, &event_ref);
                    }
                } else if matches!(event, tauri::WindowEvent::Destroyed) {
                    if let Ok(mut registry) = views().lock() { registry.remove(&event_label); }
                    if let Some(state) = event_app.try_state::<Arc<AppState>>() {
                        state.sessions.unbind(&event_label);
                    }
                    window::finish_native_retirement();
                }
            });
            window
        };
        let view = {
            let mut registry = views().lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?;
            registry.entry(label.clone()).or_insert_with(|| Arc::new(Mutex::new(View {
                revision: 0, visible: false, retiring: false,
                frame: Frame { session_ref: session_ref.clone(), sequence: 0, revision: 0,
                    target_revision, status: "waiting".into(), url: None, reason: None },
            }))).clone()
        };
        {
            let mut view = view.lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?;
            if view.retiring { return Err("COMPUTER_CONTROL_WINDOW_RETIRING".into()); }
            view.visible = true;
            clear(&mut view, "waiting", None, target_revision);
            let _ = app.emit_to(&label, EVENT, view.frame.clone());
        }
        if !owner.observation_allowed() {
            invalidate(&app, &session_ref, "COMPUTER_SESSION_STOPPED");
            return Err("COMPUTER_SESSION_STOPPED".into());
        }
        window.unminimize().map_err(|e| e.to_string())?;
        // Opening is explicit; presentation itself does not activate the app.
        #[cfg(target_os = "macos")]
        {
            let handle = window.ns_window().map_err(|e| e.to_string())?;
            let native = unsafe { &*(handle as *const objc2_app_kit::NSWindow) };
            native.orderFront(None);
        }
        #[cfg(not(target_os = "macos"))]
        window.show().map_err(|e| e.to_string())?;
        if created {
            let weak = Arc::downgrade(&view);
            let stream_app = app.clone();
            let stream_ref = session_ref.clone();
            let stream_actor = actor.clone();
            if let Err(error) = std::thread::Builder::new().name("computer-use-mirror".into()).spawn(move || {
                loop {
                    let Some(view) = weak.upgrade() else { break };
                    if view.lock().map_or(true, |v| v.retiring) { break; }
                    sample(&stream_app, &stream_actor, &stream_ref, &view);
                    std::thread::sleep(Duration::from_millis(750));
                }
            }) {
                release(&app, &session_ref);
                return Err(error.to_string());
            }
        }
        Ok(())
    })
}

fn clear(view: &mut View, status: &str, reason: Option<&str>, target_revision: u64) {
    view.revision += 1;
    view.frame.sequence += 1;
    view.frame.revision = view.revision;
    view.frame.target_revision = target_revision;
    view.frame.status = status.into();
    view.frame.url = None;
    view.frame.reason = reason.map(str::to_owned);
}

pub(crate) fn invalidate(app: &tauri::AppHandle, session_ref: &str, reason: &str) {
    let Ok(label) = label(session_ref) else { return };
    let view = views().lock().ok().and_then(|v| v.get(&label).cloned());
    if let Some(view) = view {
        if let Ok(mut view) = view.lock() {
            let target_revision = view.frame.target_revision;
            clear(&mut view, "unavailable", Some(reason), target_revision);
            let _ = app.emit_to(&label, EVENT, view.frame.clone());
        }
    }
}

pub(crate) fn hide(app: &tauri::AppHandle, session_ref: &str) -> Result<(), String> {
    let label = label(session_ref)?;
    let view = views().lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?.get(&label).cloned();
    if let Some(view) = view {
        let mut view = view.lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?;
        view.visible = false;
        let target_revision = view.frame.target_revision;
        clear(&mut view, "unavailable", Some("COMPUTER_MIRROR_HIDDEN"), target_revision);
        let _ = app.emit_to(&label, EVENT, view.frame.clone());
    }
    if let Some(window) = app.get_webview_window(&label) { window.hide().map_err(|e| e.to_string())?; }
    Ok(())
}

pub(super) fn release(app: &tauri::AppHandle, session_ref: &str) {
    let Ok(label) = label(session_ref) else { return };
    invalidate(app, session_ref, "COMPUTER_SESSION_STOPPED");
    if let Some(view) = views().lock().ok().and_then(|v| v.get(&label).cloned()) {
        if let Ok(mut view) = view.lock() { view.retiring = true; view.visible = false; }
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = app.run_on_main_thread(move || window::destroy_view(window, label));
    } else {
        if let Ok(mut registry) = views().lock() { registry.remove(&label); }
        if let Some(state) = app.try_state::<Arc<AppState>>() { state.sessions.unbind(&label); }
    }
}

fn permitted_target(app: &tauri::AppHandle, actor: &str, session_ref: &str, owner: &super::SessionOwner)
    -> Result<(NativeWindow, u64), String> {
    if !owner.observation_allowed() { return Err("COMPUTER_SESSION_STOPPED".into()); }
    if !super::host::permissions_granted() { return Err("COMPUTER_OS_PERMISSION_REQUIRED".into()); }
    let (target, revision) = window::observation_target(app, actor, session_ref)?;
    verify_target(app, &target)?;
    Ok((target, revision))
}

#[cfg(target_os = "macos")]
fn verify_target(app: &tauri::AppHandle, target: &NativeWindow) -> Result<(), String> {
    use objc2_app_kit::NSWindow;
    let id = u32::try_from(target.window_id).map_err(|_| "COMPUTER_WINDOW_REFERENCE_INVALID")?;
    let info = cua_platform_macos::windows::window_info_by_id(id).ok_or("COMPUTER_TARGET_UNAVAILABLE")?;
    if u32::try_from(info.pid).ok() != Some(target.pid) || !info.is_on_screen || info.on_current_space == Some(false) {
        return Err("COMPUTER_TARGET_UNAVAILABLE".into());
    }
    let app = app.clone();
    let recursive = window::on_main(move || Ok(app.webview_windows().values()
        .filter(|w| w.label().starts_with("computer-use-")).any(|w| {
            w.ns_window().is_ok_and(|raw| {
                let native = unsafe { &*(raw as *const NSWindow) };
                native.windowNumber() == i64::from(id) as isize
            })
        })))?;
    if recursive { return Err("COMPUTER_MIRROR_RECURSIVE_TARGET".into()); }
    Ok(())
}
#[cfg(not(target_os = "macos"))]
fn verify_target(_: &tauri::AppHandle, _: &NativeWindow) -> Result<(), String> {
    Err("COMPUTER_MIRROR_UNAVAILABLE".into())
}

fn visible(app: &tauri::AppHandle, session_ref: &str) -> bool {
    label(session_ref).ok().and_then(|l| app.get_webview_window(&l)).is_some_and(|w|
        w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(true))
}

fn sample(app: &tauri::AppHandle, actor: &str, session_ref: &str, view: &Arc<Mutex<View>>) {
    let owner = match super::session_owner(actor, session_ref) {
        Ok(owner) => owner,
        Err(_) => { invalidate(app, session_ref, "COMPUTER_SESSION_STOPPED"); return; }
    };
    let revision = match view.lock() {
        Ok(v) if v.visible && !v.retiring => v.revision,
        _ => return,
    };
    if !visible(app, session_ref) {
        invalidate(app, session_ref, "COMPUTER_MIRROR_HIDDEN");
        return;
    }
    let result = (|| {
        let (target, target_revision) = permitted_target(app, actor, session_ref, &owner)?;
        let url = capture(&target)?;
        let (current, current_revision) = permitted_target(app, actor, session_ref, &owner)?;
        if !same_target(&target, target_revision, &current, current_revision) {
            return Err("COMPUTER_TARGET_CHANGED".into());
        }
        Ok((url, target_revision))
    })();
    // All gates are checked again after capture and immediately before publication.
    let current = permitted_target(app, actor, session_ref, &owner);
    let is_visible = visible(app, session_ref);
    let (url, target_revision) = match (result, current) {
        (Ok((url, revision)), Ok((_, current))) if revision == current => (url, revision),
        (Err(error), _) | (_, Err(error)) => { invalidate(app, session_ref, &error); return; }
        _ => { invalidate(app, session_ref, "COMPUTER_TARGET_CHANGED"); return; }
    };
    let _ = window::with_target_revision(app, actor, session_ref, target_revision, || {
        let Ok(mut view) = view.lock() else { return };
        if !view.visible || view.retiring || view.revision != revision || !is_visible { return; }
        if !owner.observation_allowed() {
            clear(&mut view, "unavailable", Some("COMPUTER_SESSION_STOPPED"), target_revision);
            return;
        }
        view.frame.sequence += 1;
        view.frame.revision = view.revision;
        view.frame.target_revision = target_revision;
        view.frame.status = "live".into();
        view.frame.url = Some(url);
        view.frame.reason = None;
        if let Ok(label) = label(session_ref) { let _ = app.emit_to(&label, EVENT, view.frame.clone()); }
    });
}

fn same_target(first: &NativeWindow, revision: u64, second: &NativeWindow, current: u64) -> bool {
    first.pid == second.pid && first.window_id == second.window_id && revision == current
}

#[cfg(target_os = "macos")]
fn capture(target: &NativeWindow) -> Result<String, String> {
    use base64::Engine;
    // This public Cua API enforces its direct-capture consent before any backend.
    let bytes = cua_platform_macos::capture::screenshot_window_bytes(
        u32::try_from(target.window_id).map_err(|_| "COMPUTER_WINDOW_REFERENCE_INVALID")?,
    ).map_err(|e| format!("COMPUTER_MIRROR_CAPTURE_FAILED: {e}"))?;
    let image = image::load_from_memory(&bytes).map_err(|_| "COMPUTER_MIRROR_IMAGE_INVALID")?.thumbnail(960, 960);
    let mut encoded = std::io::Cursor::new(Vec::new());
    image.write_to(&mut encoded, image::ImageFormat::Png).map_err(|_| "COMPUTER_MIRROR_IMAGE_INVALID")?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(encoded.into_inner())))
}
#[cfg(not(target_os = "macos"))]
fn capture(_: &NativeWindow) -> Result<String, String> { Err("COMPUTER_MIRROR_UNAVAILABLE".into()) }

pub(crate) fn frame(app: &tauri::AppHandle, actor: &str, caller: &tauri::Window) -> Result<Frame, String> {
    let session_ref = caller.label().strip_prefix(PREFIX).ok_or("COMPUTER_MIRROR_WINDOW_REQUIRED")?;
    let owner = super::session_owner(actor, session_ref)?;
    let source = window::source_session(app, actor)?;
    let state = app.state::<Arc<AppState>>();
    let binding = state.sessions.get(caller.label()).ok_or("COMPUTER_WINDOW_IDENTITY_MISSING")?;
    if binding.actor.ptid != actor || binding.activation_id != source.activation_id {
        return Err("COMPUTER_WINDOW_IDENTITY_CHANGED".into());
    }
    let target = permitted_target(app, actor, session_ref, &owner);
    if let Err(error) = &target { invalidate(app, session_ref, error); }
    if !visible(app, session_ref) { invalidate(app, session_ref, "COMPUTER_MIRROR_HIDDEN"); }
    let view = views().lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?
        .get(caller.label()).cloned().ok_or("COMPUTER_MIRROR_WINDOW_REQUIRED")?;
    let read = |target_revision: Option<u64>| {
        let mut view = view.lock().map_err(|_| "COMPUTER_MIRROR_LOCK_FAILED")?;
        fence_cached_frame(&mut view, target_revision, owner.observation_allowed());
        Ok(view.frame.clone())
    };
    if let Ok((_, revision)) = target {
        window::with_target_revision(app, actor, session_ref, revision, || read(Some(revision)))?
    } else { read(None) }
}

fn fence_cached_frame(view: &mut View, target_revision: Option<u64>, allowed: bool) {
    if !allowed {
        let revision = view.frame.target_revision;
        clear(view, "unavailable", Some("COMPUTER_SESSION_STOPPED"), revision);
    } else if let Some(revision) = target_revision {
        if view.frame.target_revision != revision {
            clear(view, "waiting", Some("COMPUTER_TARGET_CHANGED"), revision);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn last_bridge_owner_survives_frame_publication_locks() {
        use super::super::{ComputerUseBridge, session, retirement_tests::WorkerFixture};
        use crate::model::agent::ClientCapabilityRequest;
        let fixture = WorkerFixture::new();
        let native = fixture.session("mirror-drop-turn");
        let actor = format!("ptid:mirror-drop-{}", ulid::Ulid::new());
        let bridge = ComputerUseBridge::new(&actor, "device", None).unwrap();
        let request = ClientCapabilityRequest {
            target_device_id: "device".into(), capability_session_id: "capability".into(),
            conversation_id: "conversation".into(), turn_id: "mirror-drop-turn".into(),
            attempt_id: "attempt".into(), ..Default::default()
        };
        bridge.sessions.lock().unwrap().insert(
            session::TaskScope::from_request(&request, "device").unwrap(), native.clone(),
        );
        let session_ref = native.session_ref();
        let retained = Arc::new(std::sync::Barrier::new(2));
        let released = Arc::new(std::sync::Barrier::new(2));
        let worker_retained = retained.clone();
        let worker_released = released.clone();
        let (sender, receiver) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            // The same ordering used by both sample and cached-frame readback:
            // original owner, attachment guard, View guard, eligibility check.
            let owner = super::super::session_owner(&actor, &session_ref).unwrap();
            let attachment = Mutex::new(2_u64);
            let view = Mutex::new(View { revision: 0, visible: true, retiring: false,
                frame: Frame { session_ref, sequence: 0, revision: 0, target_revision: 2,
                    status: "live".into(), url: Some("pixels".into()), reason: None } });
            let target_revision = attachment.lock().unwrap();
            let mut publication = view.lock().unwrap();
            worker_retained.wait();
            worker_released.wait();
            assert!(owner.observation_allowed());
            fence_cached_frame(&mut publication, Some(*target_revision), owner.observation_allowed());
            assert!(publication.frame.url.is_some());
            drop(publication);
            drop(target_revision);
            drop(owner);
            assert!(view.try_lock().is_ok());
            sender.send(()).unwrap();
        });
        retained.wait();
        drop(bridge);
        assert_eq!(native.snapshot().unwrap().state, "ready");
        released.wait();
        receiver.recv_timeout(Duration::from_secs(5)).expect("mirror publication deadlocked");
        worker.join().unwrap();
        assert!(native.retires_turn("mirror-drop-turn"));
        fixture.assert_reaped();
    }

    #[test]
    fn target_revision_and_exact_owner_both_fence_capture() {
        let a = NativeWindow { pid: 12, window_id: 3, app_name: "A".into(), title: "Doc".into() };
        let mut b = a.clone();
        assert!(same_target(&a, 2, &b, 2));
        assert!(!same_target(&a, 2, &b, 3));
        b.pid = 13;
        assert!(!same_target(&a, 2, &b, 2));
    }

    #[test]
    fn hiding_clears_pixels_and_invalidates_inflight_publication() {
        let mut view = View { revision: 4, visible: true, retiring: false,
            frame: Frame { session_ref: "computer_A".into(), sequence: 8, revision: 4,
                target_revision: 2, status: "live".into(), url: Some("pixels".into()), reason: None } };
        clear(&mut view, "unavailable", Some("COMPUTER_MIRROR_HIDDEN"), 2);
        assert_eq!(view.revision, 5);
        assert_eq!(view.frame.sequence, 9);
        assert!(view.frame.url.is_none());
    }

    #[test]
    fn cached_pixels_cannot_survive_target_switch_or_stop() {
        let mut view = View { revision: 4, visible: true, retiring: false,
            frame: Frame { session_ref: "computer_A".into(), sequence: 8, revision: 4,
                target_revision: 2, status: "live".into(), url: Some("pixels".into()), reason: None } };
        fence_cached_frame(&mut view, Some(3), true);
        assert!(view.frame.url.is_none());
        assert_eq!(view.frame.target_revision, 3);
        assert_eq!(view.frame.status, "waiting");
        view.frame.url = Some("new pixels".into());
        fence_cached_frame(&mut view, Some(3), false);
        assert!(view.frame.url.is_none());
        assert_eq!(view.frame.status, "unavailable");
    }
}
