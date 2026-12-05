//! Development-only weak observations. Never retain a native window across
//! samples or change its native lifetime, visibility, content, or ownership.
use objc2::{rc::{autoreleasepool, Weak}, msg_send, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSWindow};
use std::cell::RefCell;
use std::collections::HashMap;
use std::time::Duration;

thread_local! {
    static WINDOWS: RefCell<HashMap<String, (isize, Weak<NSWindow>)>> =
        RefCell::new(HashMap::new());
}

pub(super) fn watch(window: &tauri::WebviewWindow) {
    autoreleasepool(|_| {
        if let Ok(pointer) = window.ns_window() {
            // Called on the native main queue after the first placement.
            let native = unsafe { &*pointer.cast::<NSWindow>() };
            WINDOWS.with(|rows| {
                rows.borrow_mut().insert(
                    window.label().into(), (native.windowNumber(), Weak::from(native)),
                );
            });
            sample(window.label(), "attached", false);
        }
    });
}

fn sample(label: &str, phase: &str, finished: bool) {
    autoreleasepool(|_| WINDOWS.with(|rows| {
        let mut rows = rows.borrow_mut();
        if let Some((window_id, weak)) = rows.get(label) {
            let native = weak.load();
            let retain_count: Option<usize> = native.as_ref().map(|native| unsafe {
                msg_send![&**native, retainCount]
            });
            tracing::info!(
                %label, %phase, desktop_pid = std::process::id(), native_window = *window_id,
                native_object_alive = native.is_some(), ?retain_count,
                native_address = ?native.as_ref().map(|value| format!("{:p}", &**value)),
                has_delegate = native.as_ref().is_some_and(|value| value.delegate().is_some()),
                has_content_view = native.as_ref().is_some_and(|value| value.contentView().is_some()),
                visible = native.as_ref().is_some_and(|value| value.isVisible()),
                current_event_window = ?MainThreadMarker::new().and_then(|main| {
                    NSApplication::sharedApplication(main).currentEvent().map(|event| event.windowNumber())
                }),
                "computer wrapper native weak lifetime"
            );
        }
        if finished { rows.remove(label); }
    }));
}

pub(super) fn before_destroy(app: &tauri::AppHandle, label: &str) {
    let label = label.to_owned();
    let _ = app.run_on_main_thread(move || sample(&label, "before_destroy", false));
}

pub(super) fn after_destroyed(app: &tauri::AppHandle, label: &str) {
    sample(label, "destroyed_event", false);
    let app = app.clone();
    let label = label.to_owned();
    let _ = std::thread::Builder::new().name("computer-window-observe".into()).spawn(move || {
        for (index, delay) in [100, 1_000, 5_000].into_iter().enumerate() {
            std::thread::sleep(Duration::from_millis(delay));
            let label = label.clone();
            let _ = app.run_on_main_thread(move || sample(&label, "after_destroyed", index == 2));
        }
    });
}
