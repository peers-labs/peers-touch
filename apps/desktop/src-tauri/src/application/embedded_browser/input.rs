//! Native input cannot bypass the worker lease. A local AppKit monitor sees
//! events before the hosted page; shortcuts return to the shared React shell.

use std::ptr::NonNull;
use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject, MainThreadMarker};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSView};
use objc2_web_kit::WKWebView;
use tauri::Emitter;
use super::NativeTab;

pub(super) struct InputMonitor(Retained<AnyObject>);

impl Drop for InputMonitor {
    fn drop(&mut self) { unsafe { NSEvent::removeMonitor(&self.0) }; }
}

pub(super) fn install(tab: NativeTab, web: Retained<WKWebView>) -> Result<InputMonitor, String> {
    let block = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        let event_ref = unsafe { event.as_ref() };
        if web.isHidden() { return event.as_ptr(); }
        let Some(window) = web.window() else { return event.as_ptr(); };
        let Some(mtm) = MainThreadMarker::new() else { return std::ptr::null_mut(); };
        if event_ref.window(mtm).as_deref() != Some(&*window) { return event.as_ptr(); }
        let keyboard = matches!(event_ref.r#type(), NSEventType::KeyDown | NSEventType::KeyUp | NSEventType::FlagsChanged);
        let in_page = if keyboard {
            window.firstResponder().and_then(|responder| {
                responder.downcast_ref::<NSView>().map(|view| view.isDescendantOf(&web))
            }).unwrap_or(false)
        } else {
            let point = web.convertPoint_fromView(event_ref.locationInWindow(), None);
            let bounds = web.bounds();
            point.x >= 0.0 && point.y >= 0.0
                && point.x < bounds.size.width && point.y < bounds.size.height
        };
        if !in_page { return event.as_ptr(); }
        if event_ref.r#type() == NSEventType::KeyDown {
            let flags = event_ref.modifierFlags();
            let action = if flags.contains(NSEventModifierFlags::Command) { match event_ref.keyCode() {
                37 => Some("address"), 13 => Some("close"), 15 => Some("reload"),
                17 => Some(if flags.contains(NSEventModifierFlags::Shift) { "reopen" } else { "new-tab" }),
                33 => Some("back"), 30 => Some("forward"),
                _ => None,
            } } else if flags.contains(NSEventModifierFlags::Control) && event_ref.keyCode() == 48 {
                Some(if flags.contains(NSEventModifierFlags::Shift) { "previous-tab" } else { "next-tab" })
            } else { None };
            if let Some(action) = action {
                let _ = tab.app.emit("embedded-browser://event", serde_json::json!({
                    "sessionId": tab.session_id, "tabId": tab.tab_id, "kind": "shortcut", "action": action,
                }));
                return std::ptr::null_mut();
            }
        }
        if !crate::application::browser::native_human_input_allowed(&tab.session_id) {
            let _ = tab.app.emit("embedded-browser://event", serde_json::json!({
                "sessionId": tab.session_id, "tabId": tab.tab_id, "kind": "control-required",
            }));
            return std::ptr::null_mut();
        }
        crate::application::browser::native_input_observed(&tab);
        event.as_ptr()
    });
    let mask = NSEventMask::KeyDown | NSEventMask::KeyUp | NSEventMask::FlagsChanged
        | NSEventMask::LeftMouseDown | NSEventMask::LeftMouseUp | NSEventMask::LeftMouseDragged
        | NSEventMask::RightMouseDown | NSEventMask::RightMouseUp | NSEventMask::OtherMouseDown
        | NSEventMask::OtherMouseUp | NSEventMask::ScrollWheel;
    unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &block) }
        .map(InputMonitor).ok_or_else(|| "BROWSER_HOST_UNAVAILABLE: native input monitor unavailable".into())
}
