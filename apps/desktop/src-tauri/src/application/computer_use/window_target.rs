//! Exact-window geometry projection. No application activation or input delivery.
use super::tools::NativeWindow;
use tauri::WebviewWindow;
#[cfg(target_os = "macos")]
use tauri::Manager;

pub(super) const COLLAPSED: (f64, f64) = (164.0, 40.0);
pub(super) const EXPANDED: (f64, f64) = (244.0, 340.0);

#[cfg(target_os = "macos")]
pub(super) fn place(
    window: &WebviewWindow,
    target: &NativeWindow,
    expanded: bool,
    hidden: bool,
) -> Result<bool, String> {
    use dispatch2::DispatchQueue;
    use objc2::{MainThreadMarker, rc::autoreleasepool};
    use objc2_app_kit::{NSScreen, NSWindow, NSWindowAnimationBehavior, NSWindowOrderingMode};
    use objc2_core_foundation::{CFBoolean, CFDictionary, CFNumber, CFString, CFType, CGRect};
    use objc2_core_graphics::{
        CGDisplayBounds, CGMainDisplayID, CGRectMakeWithDictionaryRepresentation,
        CGWindowListCopyWindowInfo, CGWindowListOption, kCGWindowBounds,
        kCGWindowIsOnscreen, kCGWindowOwnerPID,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let id = u32::try_from(target.window_id).map_err(|_| "COMPUTER_WINDOW_REFERENCE_INVALID")?;
    let info = CGWindowListCopyWindowInfo(CGWindowListOption::OptionIncludingWindow, id);
    // Apple's window-info array contains CF objects; each entry and field is
    // still type-checked before reading it.
    let row = info.as_ref().and_then(|rows| unsafe { rows.cast_unchecked::<CFType>() }.get(0))
        .and_then(|row| row.downcast::<CFDictionary>().ok());
    let mut bounds = CGRect::default();
    let visible = row.as_ref().is_some_and(|row| unsafe {
        // CGWindow dictionaries use documented CFString keys and CFType values.
        let row = row.cast_unchecked::<CFString, CFType>();
        let pid = row.get(kCGWindowOwnerPID)
            .and_then(|value| value.downcast::<CFNumber>().ok())
            .and_then(|value| value.as_i64());
        let onscreen = row.get(kCGWindowIsOnscreen)
            .and_then(|value| value.downcast::<CFBoolean>().ok())
            .is_some_and(|value| value.as_bool());
        let rect = row.get(kCGWindowBounds)
            .and_then(|value| value.downcast::<CFDictionary>().ok());
        pid == Some(i64::from(target.pid)) && onscreen
            && rect.is_some_and(|rect| CGRectMakeWithDictionaryRepresentation(Some(&rect), &mut bounds))
            && [bounds.origin.x, bounds.origin.y, bounds.size.width, bounds.size.height]
                .iter().all(|value| value.is_finite())
            && bounds.size.width > 0.0 && bounds.size.height > 0.0
    });
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    let apply = move || autoreleasepool(|_| {
        // Resolve the live handle on the main queue so terminal destruction
        // cannot invalidate a pointer captured by the tracking worker.
        let Some(window) = app.get_webview_window(&label) else { return false };
        let Ok(native) = window.ns_window() else { return false };
        // Tauri owns an NSWindow; do not reinterpret its class as NSPanel.
        let native = unsafe { &*(native as *const NSWindow) };
        // This attached control has no independent window transition. AppKit's
        // order animation can retain a closed window beyond Destroyed and the
        // event-wait pool drain; the shared control owns its visible motion.
        native.setAnimationBehavior(NSWindowAnimationBehavior::None);
        if !visible || hidden {
            native.orderOut(None);
            return false;
        }
        // CGWindow bounds and Cocoa frames are logical points, independent of
        // Retina scale. Both use the main display as the global origin.
        let desktop_top = CGDisplayBounds(CGMainDisplayID()).size.height;
        let target_top = desktop_top - bounds.origin.y;
        let screens = NSScreen::screens(MainThreadMarker::new().expect("AppKit main queue"));
        let target_center = (
            bounds.origin.x + bounds.size.width / 2.0,
            target_top - bounds.size.height / 2.0,
        );
        let screen = screens.iter().find(|screen| {
            let frame = screen.frame();
            target_center.0 >= frame.origin.x
                && target_center.0 < frame.origin.x + frame.size.width
                && target_center.1 >= frame.origin.y
                && target_center.1 < frame.origin.y + frame.size.height
        }).or_else(|| screens.iter().next());
        let Some(screen) = screen else {
            native.orderOut(None);
            return false;
        };
        let visible_frame = screen.visibleFrame();
        let width = if expanded { EXPANDED.0 } else { COLLAPSED.0 };
        let (x, top) = anchor(
            bounds.origin.x, target_top, bounds.size.width,
            visible_frame.origin.x, visible_frame.origin.y + visible_frame.size.height,
            visible_frame.size.width, EXPANDED.0,
        );
        let top = top.max(visible_frame.origin.y + COLLAPSED.1).min(
            visible_frame.origin.y + visible_frame.size.height,
        );
        let (bottom, height, menu_above) = control_frame(
            expanded, top, visible_frame.origin.y,
            visible_frame.origin.y + visible_frame.size.height,
        );
        let frame = NSRect::new(NSPoint::new(x, bottom), NSSize::new(width, height));
        if native.frame() != frame {
            native.setFrame_display(frame, true);
        }
        // Target-relative stacking respects other applications. Neither show
        // nor the tracking loop makes this application/key window active.
        native.orderWindow_relativeTo(NSWindowOrderingMode::Above, isize::try_from(id).unwrap());
        menu_above
    });
    let above = if MainThreadMarker::new().is_some() {
        apply()
    } else {
        let mut above = false;
        DispatchQueue::main().exec_sync(|| { above = apply(); });
        above
    };
    Ok(above)
}

/// The trigger retains its screen position when the menu changes direction.
fn control_frame(expanded: bool, button_top: f64, screen_bottom: f64, screen_top: f64) -> (f64, f64, bool) {
    if !expanded {
        return (button_top - COLLAPSED.1, COLLAPSED.1, false);
    }
    let below = (button_top - screen_bottom).max(COLLAPSED.1);
    let above = (screen_top - button_top + COLLAPSED.1).max(COLLAPSED.1);
    let menu_above = below < EXPANDED.1 && above > below;
    let height = EXPANDED.1.min(if menu_above { above } else { below });
    let bottom = if menu_above { button_top - COLLAPSED.1 } else { button_top - height };
    (bottom, height, menu_above)
}

/// Prefer the space above the target. At a screen's top edge, use its title
/// bar after the traffic lights, keeping the target's left edge as the anchor.
fn anchor(
    target_left: f64, target_top: f64, target_width: f64,
    screen_left: f64, screen_top: f64, screen_width: f64, control_width: f64,
) -> (f64, f64) {
    let above = target_top + COLLAPSED.1 <= screen_top;
    let left = target_left + if above { 0.0 } else { 80.0 };
    let x = left.clamp(screen_left, (screen_left + screen_width - control_width).max(screen_left));
    let top = if above { target_top + COLLAPSED.1 } else { target_top - 4.0 };
    // Tiny targets cannot safely host a title-bar control.
    if !above && target_width < 80.0 + COLLAPSED.0 {
        return (x, screen_top);
    }
    (x, top)
}

#[cfg(not(target_os = "macos"))]
pub(super) fn place(
    window: &WebviewWindow, _target: &NativeWindow, _expanded: bool, _hidden: bool,
) -> Result<bool, String> {
    let _ = window.hide();
    Err("COMPUTER_WINDOW_ATTACHMENT_UNAVAILABLE".into())
}

#[cfg(test)]
mod tests {
    use super::{anchor, control_frame};

    #[test]
    fn attached_anchor_preserves_traffic_lights_and_negative_display_coordinates() {
        assert_eq!(anchor(120.0, 800.0, 600.0, 0.0, 1000.0, 1600.0, 164.0), (120.0, 840.0));
        assert_eq!(anchor(0.0, 1000.0, 600.0, 0.0, 1000.0, 1600.0, 164.0), (80.0, 996.0));
        assert_eq!(anchor(-1400.0, 800.0, 600.0, -1600.0, 1000.0, 1600.0, 244.0), (-1400.0, 840.0));
        assert_eq!(anchor(1550.0, 800.0, 600.0, 0.0, 1000.0, 1600.0, 244.0), (1356.0, 840.0));
    }

    #[test]
    fn menu_uses_only_visible_space_without_moving_the_button() {
        assert_eq!(control_frame(true, 220.0, 100.0, 1000.0), (180.0, 340.0, true));
        assert_eq!(control_frame(true, 800.0, 100.0, 1000.0), (460.0, 340.0, false));
        assert_eq!(control_frame(false, 220.0, 100.0, 1000.0), (180.0, 40.0, false));
        for height in [40.0, 60.0, 72.0, 80.0] {
            let (bottom, actual_height, _) = control_frame(true, height, 0.0, height);
            assert!(bottom >= 0.0 && bottom + actual_height <= height);
        }
    }
}
