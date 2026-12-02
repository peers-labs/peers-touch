//! Surface-aware macOS traffic-light chrome.
//!
//! # Compact placement is solved by AppKit Auto Layout
//!
//! The real standard window buttons stay in their original title-bar container
//! with their native actions. Constraints compact the cluster into the 60pt
//! icon rail; AppKit resolves them in its own layout pass, including resize.
//! The container and vertical center remain native. Manual frame writes,
//! resize callbacks and Tao's content-draw inset lose that layout race and can
//! clip the lights against the rounded corner.
//! Login hides minimize and zoom; the ready shell shows all three.

/// Traffic-light chrome matching the auth / ready window surfaces.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum TrafficLightMode {
    /// Single close light; minimize and zoom stay hidden (login surface).
    Auth,
    /// Standard three-light cluster, all visible (ready shell).
    Ready,
}

/// Button slots in AppKit left-to-right order.
const CLOSE: usize = 0;
const MINIATURIZE: usize = 1;
const ZOOM: usize = 2;
const LIGHT_COUNT: usize = 3;

/// Per-light hidden flags for a mode. The close light is always visible.
fn hidden_flags(mode: TrafficLightMode) -> [bool; LIGHT_COUNT] {
    match mode {
        TrafficLightMode::Auth => [false, true, true],
        TrafficLightMode::Ready => [false, false, false],
    }
}

/// Apply the requested surface to AppKit's original buttons. The caller gets
/// success only after native layout and visibility readback on the main thread.
#[cfg(target_os = "macos")]
pub(crate) fn apply<W: NativeWindowHandle>(window: &W, mode: TrafficLightMode) -> Result<(), String> {
    let window_handle = window
        .ns_handle()
        .ok_or_else(|| "traffic lights: native window handle unavailable".to_string())?;
    macos::apply_chrome(window_handle, mode)
}

/// Non-macOS hosts retain their own native title bar.
#[cfg(not(target_os = "macos"))]
pub(crate) fn apply<W>(_window: &W, _mode: TrafficLightMode) -> Result<(), String> {
    Ok(())
}

/// Uniform native handle access for the two Tauri window types this module
/// receives: [`tauri::WebviewWindow`] during setup and [`tauri::Window`] inside
/// Tauri commands.
#[cfg(target_os = "macos")]
pub(crate) trait NativeWindowHandle {
    fn ns_handle(&self) -> Option<usize>;
}

#[cfg(target_os = "macos")]
impl NativeWindowHandle for tauri::Window {
    fn ns_handle(&self) -> Option<usize> {
        self.ns_window().ok().map(|handle| handle as usize)
    }
}

#[cfg(target_os = "macos")]
impl NativeWindowHandle for tauri::WebviewWindow {
    fn ns_handle(&self) -> Option<usize> {
        self.ns_window().ok().map(|handle| handle as usize)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use dispatch2::DispatchQueue;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSLayoutConstraint, NSWindow, NSWindowButton};
    use objc2_foundation::{NSArray, NSSize, NSString};

    const KINDS: [NSWindowButton; LIGHT_COUNT] = [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ];

    const LIGHT_DIAMETER: f64 = 12.0;
    const LIGHT_HIT_DIAMETER: f64 = 14.0;
    const LEADING_INSET: f64 = 5.0;
    const LIGHT_STEP: f64 = 18.0;

    pub(super) fn apply_chrome(window_handle: usize, mode: TrafficLightMode) -> Result<(), String> {
        let apply = move || {
            let ns_window = unsafe { &*(window_handle as *const NSWindow) };
            let hidden = hidden_flags(mode);
            let buttons = KINDS.map(|kind| ns_window.standardWindowButton(kind));
            if let Some(slot) = buttons.iter().position(Option::is_none) {
                return Err(format!("traffic lights: {mode:?} button {slot} is missing"));
            }
            for (slot, button) in buttons.iter().enumerate() {
                if let Some(button) = button {
                    // SAFETY: The window owns the view tree throughout this
                    // uninterrupted main-thread operation.
                    if let Some(parent) = unsafe { button.superview() } {
                        let identifier =
                            NSString::from_str(&format!("peers.traffic-light.{slot}.leading"));
                        let installed = parent.constraints().iter().any(|constraint| {
                            constraint.isActive()
                                && constraint.identifier().as_deref() == Some(&*identifier)
                        });
                        if !installed {
                            button.setTranslatesAutoresizingMaskIntoConstraints(false);
                            let leading = button.leadingAnchor().constraintEqualToAnchor_constant(
                                &parent.leadingAnchor(),
                                LEADING_INSET + LIGHT_STEP * slot as f64,
                            );
                            leading.setIdentifier(Some(&identifier));
                            let constraints = NSArray::from_retained_slice(&[
                                leading,
                                button
                                    .centerYAnchor()
                                    .constraintEqualToAnchor(&parent.centerYAnchor()),
                                button
                                    .widthAnchor()
                                    .constraintEqualToConstant(LIGHT_HIT_DIAMETER),
                                button
                                    .heightAnchor()
                                    .constraintEqualToConstant(LIGHT_HIT_DIAMETER),
                            ]);
                            NSLayoutConstraint::activateConstraints(&constraints);
                        }
                    }
                    // AppKit's standard button cell keeps its 14pt drawing
                    // size even with smaller constraints or controlSize.
                    // Scale its drawing coordinates, not its frame or layer
                    // transform (AppKit owns and rewrites those transforms).
                    // Assigning absolute bounds keeps transitions idempotent.
                    let drawing_size = LIGHT_HIT_DIAMETER * LIGHT_HIT_DIAMETER / LIGHT_DIAMETER;
                    button.setBoundsSize(NSSize::new(drawing_size, drawing_size));
                    button.setHidden(hidden[slot]);
                }
            }
            // SAFETY: The content view's parent is owned by this live window.
            if let Some(frame_view) = ns_window
                .contentView()
                .and_then(|view| unsafe { view.superview() })
            {
                frame_view.layoutSubtreeIfNeeded();
            }
            for (slot, kind) in KINDS.iter().enumerate() {
                if !ns_window
                    .standardWindowButton(*kind)
                    .is_some_and(|button| button.isHidden() == hidden[slot])
                {
                    return Err(format!("traffic lights: {mode:?} button {slot} did not settle"));
                }
            }
            tracing::debug!(?mode, "traffic lights: confirmed native visibility");
            Ok(())
        };
        if MainThreadMarker::new().is_some() {
            apply()
        } else {
            let mut result = Ok(());
            DispatchQueue::main().exec_sync(|| result = apply());
            result
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_mode_hides_only_minimize_and_zoom() {
        assert_eq!(hidden_flags(TrafficLightMode::Auth), [false, true, true]);
    }

    #[test]
    fn ready_mode_shows_every_light() {
        assert_eq!(hidden_flags(TrafficLightMode::Ready), [false, false, false]);
    }

    #[test]
    fn close_light_is_never_hidden() {
        assert!(!hidden_flags(TrafficLightMode::Auth)[CLOSE]);
        assert!(!hidden_flags(TrafficLightMode::Ready)[CLOSE]);
    }
}
