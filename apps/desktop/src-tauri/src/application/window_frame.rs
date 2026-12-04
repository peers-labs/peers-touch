//! Platform frame access. AppKit applies size and origin in a single mutation.
use super::window_motion::Frame;
use super::window_sizing::{WindowGeometry, WindowSizingState};
use std::sync::atomic::Ordering;
use tauri::Window;

#[cfg(target_os = "macos")]
fn with_window<T: Send>(
    window: &Window<tauri::Wry>,
    action: impl FnOnce(&objc2_app_kit::NSWindow) -> T + Send,
) -> Result<T, String> {
    use dispatch2::DispatchQueue;
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;
    let handle = window.ns_window().map_err(|error| error.to_string())? as usize;
    let apply = move || action(unsafe { &*(handle as *const NSWindow) });
    if MainThreadMarker::new().is_some() {
        Ok(apply())
    } else {
        let mut result = None;
        DispatchQueue::main().exec_sync(|| result = Some(apply()));
        result.ok_or_else(|| "native frame operation did not execute".into())
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn read(
    window: &Window<tauri::Wry>,
    geometry: WindowGeometry,
) -> Result<(Frame, Frame), String> {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    with_window(window, |native| {
        let frame = native.frame();
        let target = native.frameRectForContentRect(NSRect::new(
            NSPoint::new(0.0, 0.0),
            NSSize::new(geometry.width(), geometry.height()),
        ));
        let current = Frame {
            x: frame.origin.x,
            y: frame.origin.y,
            width: frame.size.width,
            height: frame.size.height,
        };
        (
            current,
            Frame::around(current.center(), target.size.width, target.size.height),
        )
    })
}

#[cfg(target_os = "macos")]
pub(crate) fn apply(
    window: &Window<tauri::Wry>,
    frame: Frame,
    _decoration: (f64, f64),
    state: &WindowSizingState,
    generation: u64,
) -> Result<bool, String> {
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    with_window(window, |native| {
        if state.motion_generation.load(Ordering::Acquire) != generation {
            return false;
        }
        native.setFrame_display(
            NSRect::new(
                NSPoint::new(frame.x, frame.y),
                NSSize::new(frame.width, frame.height),
            ),
            true,
        );
        true
    })
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn target_frame_size(
    geometry: WindowGeometry,
    inner: tauri::PhysicalSize<u32>,
    outer: tauri::PhysicalSize<u32>,
    scale: f64,
) -> tauri::LogicalSize<f64> {
    tauri::LogicalSize::new(
        geometry.width() + f64::from(outer.width.saturating_sub(inner.width)) / scale,
        geometry.height() + f64::from(outer.height.saturating_sub(inner.height)) / scale,
    )
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn read(
    window: &Window<tauri::Wry>,
    geometry: WindowGeometry,
) -> Result<(Frame, Frame), String> {
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let position = window
        .outer_position()
        .map_err(|error| error.to_string())?
        .to_logical::<f64>(scale);
    let inner = window.inner_size().map_err(|error| error.to_string())?;
    let outer = window.outer_size().map_err(|error| error.to_string())?;
    let size = outer.to_logical::<f64>(scale);
    let target = target_frame_size(geometry, inner, outer, scale);
    let frame = Frame {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    Ok((
        frame,
        Frame::around(
            frame.center(),
            target.width,
            target.height,
        ),
    ))
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn apply(
    window: &Window<tauri::Wry>,
    frame: Frame,
    decoration: (f64, f64),
    state: &WindowSizingState,
    generation: u64,
) -> Result<bool, String> {
    if state.motion_generation.load(Ordering::Acquire) != generation {
        return Ok(false);
    }
    // Configure events are asynchronous: decoration extents, not newly queued
    // size getters, determine the requested content size.
    window
        .set_size(tauri::LogicalSize::new(
            frame.width - decoration.0,
            frame.height - decoration.1,
        ))
        .map_err(|error| error.to_string())?;
    window
        .set_position(tauri::LogicalPosition::new(frame.x, frame.y))
        .map_err(|error| error.to_string())?;
    Ok(true)
}
