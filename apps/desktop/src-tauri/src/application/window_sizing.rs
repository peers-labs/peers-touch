//! Single owner for surface geometry, physical motion and user size memory.
use super::window_frame;
use super::window_motion::WindowMotion;
use super::window_presentation::Presentation;
use crate::infrastructure::storage::{self, StorageKind};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
#[cfg(feature = "acceptance-webdriver")]
use std::sync::OnceLock;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Window, WindowEvent};

pub(crate) const AUTH_WINDOW_WIDTH: f64 = 360.0;
pub(crate) const AUTH_WINDOW_HEIGHT: f64 = 640.0;
pub(crate) const DEFAULT_READY_WIDTH: f64 = 1200.0;
pub(crate) const DEFAULT_READY_HEIGHT: f64 = 800.0;
// Smallest usable content area. The ready layout degrades to drawers at
// narrow widths and scrolls internally, so 320x440 still renders the core
// chat surface on very small screens (e.g. 768p laptops with panels).
pub(crate) const MIN_WINDOW_WIDTH: f64 = 320.0;
pub(crate) const MIN_WINDOW_HEIGHT: f64 = 440.0;
// Breathing room between the window frame and monitor edges/panels when the
// requested size has to be clamped to a small display.
const SCREEN_EDGE_MARGIN: f64 = 12.0;
// How long a clamped frame must remain unchanged before we accept it as the
// WM's settled pose instead of the ideal requested frame.
const CLAMP_STABILITY_POLL: Duration = Duration::from_millis(60);
const PERSIST_DEBOUNCE_MS: u64 = 350;
const SURFACE_AUTH: u8 = 0;
const SURFACE_READY: u8 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct WindowGeometry {
    width: f64,
    height: f64,
}

impl WindowGeometry {
    fn new(width: f64, height: f64) -> Self {
        Self { width, height }
    }
    pub(crate) fn width(self) -> f64 {
        self.width
    }
    pub(crate) fn height(self) -> f64 {
        self.height
    }
    fn is_usable(&self) -> bool {
        self.width.is_finite()
            && self.height.is_finite()
            && (MIN_WINDOW_WIDTH..=10_000.0).contains(&self.width)
            && (MIN_WINDOW_HEIGHT..=10_000.0).contains(&self.height)
    }
    fn matches(self, other: Self) -> bool {
        (self.width - other.width).abs() <= 1.0 && (self.height - other.height).abs() <= 1.0
    }
}

/// Fit a preferred content geometry into an available content area.
///
/// The requested size is a preference, never a hard requirement: on smaller
/// displays (1366x768, virtual frames, panels) the window shrinks to fit while
/// staying above the minimum usable size. `available_*` must already be net of
/// window decorations and any known panels; callers measure the monitor and
/// decoration extents.
pub(crate) fn fit_geometry(
    geometry: WindowGeometry,
    available_width: f64,
    available_height: f64,
) -> WindowGeometry {
    let max_width = available_width.max(MIN_WINDOW_WIDTH);
    let max_height = available_height.max(MIN_WINDOW_HEIGHT);
    WindowGeometry::new(
        geometry.width().clamp(MIN_WINDOW_WIDTH, max_width),
        geometry.height().clamp(MIN_WINDOW_HEIGHT, max_height),
    )
}

/// Resolve the largest content area that fits the monitor the window is on,
/// subtracting the platform decoration extents measured from the current
/// inner/outer frames. Falls back to the untouched geometry when monitor or
/// scale information is unavailable.
fn fit_geometry_to_monitor(
    window: &Window<tauri::Wry>,
    geometry: WindowGeometry,
) -> WindowGeometry {
    let (Ok(scale), Ok(monitor)) = (window.scale_factor(), window.current_monitor()) else {
        return geometry;
    };
    let Some(monitor) = monitor else {
        return geometry;
    };
    let monitor_width = f64::from(monitor.size().width) / scale;
    let monitor_height = f64::from(monitor.size().height) / scale;
    // Decoration extents are outer-minus-inner in logical pixels. Measurement
    // can transiently disagree during the auth->ready transition; treat a
    // negative/zero result as "no extra chrome" rather than shrinking wrongly.
    let (decoration_w, decoration_h) = match (window.inner_size(), window.outer_size()) {
        (Ok(inner), Ok(outer)) => (
            (f64::from(outer.width.saturating_sub(inner.width)) / scale).max(0.0),
            (f64::from(outer.height.saturating_sub(inner.height)) / scale).max(0.0),
        ),
        _ => (0.0, 0.0),
    };
    fit_geometry(
        geometry,
        monitor_width - decoration_w - SCREEN_EDGE_MARGIN,
        monitor_height - decoration_h - SCREEN_EDGE_MARGIN,
    )
}

fn parse_geometry(raw: &str) -> Option<WindowGeometry> {
    serde_json::from_str::<WindowGeometry>(raw)
        .ok()
        .filter(WindowGeometry::is_usable)
}

fn geometry_path() -> Result<std::path::PathBuf, String> {
    storage::app_file_path("desktop", StorageKind::Config, &["window", "geometry.json"])
        .map_err(|error| format!("resolve window geometry path: {error:?}"))
}

fn load_geometry() -> Option<WindowGeometry> {
    parse_geometry(&std::fs::read_to_string(geometry_path().ok()?).ok()?)
}

fn save_geometry(geometry: WindowGeometry) {
    let Ok(path) = geometry_path() else { return };
    if let Some(parent) = path.parent() {
        if let Err(error) = std::fs::create_dir_all(parent) {
            tracing::warn!(%error, "window sizing: create geometry dir failed");
            return;
        }
    }
    let Ok(bytes) = serde_json::to_vec(&geometry) else {
        return;
    };
    if let Err(error) = std::fs::write(path, bytes) {
        tracing::warn!(%error, "window sizing: persist geometry failed");
    }
}

#[derive(Debug)]
struct RunningMotion {
    spring: WindowMotion,
    sampled_at: Instant,
}

#[derive(Debug, Default)]
pub(crate) struct WindowSizingState {
    surface: AtomicU8,
    applying_programmatic: AtomicBool,
    pub(crate) motion_generation: AtomicU64,
    persist_generation: AtomicU64,
    motion: Mutex<Option<RunningMotion>>,
    last_programmatic: Mutex<Option<WindowGeometry>>,
    #[cfg(feature = "acceptance-webdriver")]
    placement: OnceLock<AcceptancePlacement>,
    #[cfg(all(feature = "acceptance-webdriver", target_os = "linux"))]
    placement_applied: AtomicBool,
}

impl WindowSizingState {
    pub(crate) async fn apply_auth_surface(
        window: &Window<tauri::Wry>,
        state: &Arc<Self>,
        reduced_motion: bool,
    ) -> Result<WindowGeometry, String> {
        state
            .transition(
                window,
                fit_geometry_to_monitor(
                    window,
                    WindowGeometry::new(AUTH_WINDOW_WIDTH, AUTH_WINDOW_HEIGHT),
                ),
                SURFACE_AUTH,
                reduced_motion,
            )
            .await
    }

    pub(crate) async fn apply_ready_surface(
        window: &Window<tauri::Wry>,
        state: &Arc<Self>,
        reduced_motion: bool,
    ) -> Result<WindowGeometry, String> {
        let geometry = load_geometry().unwrap_or(WindowGeometry::new(
            DEFAULT_READY_WIDTH,
            DEFAULT_READY_HEIGHT,
        ));
        // Adapt the remembered/default size to the actual monitor so 768p
        // laptops and virtual frames never request an unreachable frame.
        let geometry = fit_geometry_to_monitor(window, geometry);
        state
            .transition(window, geometry, SURFACE_READY, reduced_motion)
            .await
    }

    async fn transition(
        self: &Arc<Self>,
        window: &Window<tauri::Wry>,
        geometry: WindowGeometry,
        surface: u8,
        reduced_motion: bool,
    ) -> Result<WindowGeometry, String> {
        // Invalidate a user-write waiter before the first programmatic frame.
        let generation = {
            let _running = self.motion.lock().unwrap();
            self.persist_generation.fetch_add(1, Ordering::AcqRel);
            self.applying_programmatic.store(true, Ordering::Release);
            self.motion_generation.fetch_add(1, Ordering::AcqRel) + 1
        };
        let result = async {
            #[cfg(all(feature = "acceptance-webdriver", target_os = "linux"))]
            self.apply_pending_acceptance_placement(window, generation)
                .await?;
            self.animate(window, geometry, generation, reduced_motion)
                .await
        }
        .await;
        let resting = observed_geometry(window);
        let mut running = self.motion.lock().unwrap();
        if self.motion_generation.load(Ordering::Acquire) == generation {
            *self.last_programmatic.lock().unwrap() = resting;
            if result.is_ok() {
                self.surface.store(surface, Ordering::Release);
            }
            *running = None;
            self.applying_programmatic.store(false, Ordering::Release);
        }
        result.map(|()| geometry)
    }

    #[cfg(all(feature = "acceptance-webdriver", target_os = "linux"))]
    async fn apply_pending_acceptance_placement(
        &self,
        window: &Window<tauri::Wry>,
        generation: u64,
    ) -> Result<(), String> {
        let Some(placement) = self.placement.get() else {
            return Ok(());
        };
        if self.placement_applied.load(Ordering::Acquire) {
            return Ok(());
        }
        let ready = load_geometry().unwrap_or(WindowGeometry::new(
            DEFAULT_READY_WIDTH,
            DEFAULT_READY_HEIGHT,
        ));
        let (current, target) = window_frame::read(window, ready)?;
        let frame = placement.anchored_frame(current, target)?;
        if !window_frame::apply(
            window,
            frame,
            (target.width - ready.width, target.height - ready.height),
            self,
            generation,
        )? {
            return Err("window surface superseded".into());
        }
        let deadline = Instant::now() + Duration::from_millis(350);
        loop {
            if self.motion_generation.load(Ordering::Acquire) != generation {
                return Err("window surface superseded".into());
            }
            let (actual, _) = window_frame::read(window, ready)?;
            if (actual.center().0 - frame.center().0).abs() <= 0.5
                && (actual.center().1 - frame.center().1).abs() <= 0.5
                && (actual.width - frame.width).abs() <= 1.0
                && (actual.height - frame.height).abs() <= 1.0
            {
                self.placement_applied.store(true, Ordering::Release);
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err("initial native window placement did not settle".into());
            }
            tokio::time::sleep(Duration::from_micros(16_667)).await;
        }
    }

    async fn animate(
        self: &Arc<Self>,
        window: &Window<tauri::Wry>,
        geometry: WindowGeometry,
        generation: u64,
        reduced_motion: bool,
    ) -> Result<(), String> {
        let (observed, target) = window_frame::read(window, geometry)?;
        let decoration = (
            target.width - geometry.width,
            target.height - geometry.height,
        );
        let presentation = if (observed.width - target.width).abs() > 1.0
            || (observed.height - target.height).abs() > 1.0
        {
            Some(Presentation::begin(window, self, generation, geometry).await?)
        } else {
            None
        };
        let now = Instant::now();
        {
            let mut running = self.motion.lock().unwrap();
            if self.motion_generation.load(Ordering::Acquire) != generation {
                return Err("window surface superseded".into());
            }
            if let Some(previous) = running.as_mut() {
                previous
                    .spring
                    .advance(now.duration_since(previous.sampled_at).as_secs_f64());
                previous.spring.retarget(observed, target);
                previous.sampled_at = now;
            } else {
                *running = Some(RunningMotion {
                    spring: WindowMotion::new(observed, target, (0.0, 0.0)),
                    sampled_at: now,
                });
            }
        }
        let mut clock = tokio::time::interval(Duration::from_micros(16_667));
        clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            clock.tick().await;
            if self.motion_generation.load(Ordering::Acquire) != generation {
                return Err("window surface superseded".into());
            }
            let (frame, settled) = {
                let mut running = self.motion.lock().unwrap();
                if self.motion_generation.load(Ordering::Acquire) != generation {
                    return Err("window surface superseded".into());
                }
                let running = running.as_mut().ok_or("window motion was cancelled")?;
                let now = Instant::now();
                running
                    .spring
                    .advance(now.duration_since(running.sampled_at).as_secs_f64());
                running.sampled_at = now;
                let settled = reduced_motion || running.spring.settled();
                (
                    if settled {
                        running.spring.finish()
                    } else {
                        running.spring.frame()
                    },
                    settled,
                )
            };
            // Never hold the motion mutex across native dispatch: AppKit can
            // synchronously deliver resize events inside setFrame.
            if !window_frame::apply(window, frame, decoration, self, generation)? {
                return Err("window surface superseded".into());
            }
            if settled {
                // Configure is asynchronous on some platforms. Never report
                // settled geometry while native getters still show the old pose.
                let deadline = Instant::now() + Duration::from_millis(350);
                loop {
                    if self.motion_generation.load(Ordering::Acquire) != generation {
                        return Err("window surface superseded".into());
                    }
                    let (actual, _) = window_frame::read(window, geometry)?;
                    if (actual.width - frame.width).abs() <= 1.0
                        && (actual.height - frame.height).abs() <= 1.0
                        && (actual.center().0 - frame.center().0).abs() <= 0.5
                        && (actual.center().1 - frame.center().1).abs() <= 0.5
                    {
                        break;
                    }
                    if Instant::now() >= deadline {
                        // On small screens or unusual WMs the compositor may
                        // clamp the requested frame to the work area, so the
                        // exact ideal frame is unreachable. Accept a stable,
                        // usable clamped pose instead of failing boot: the
                        // responsive UI adapts to the smaller content area.
                        let Ok((first, _)) = window_frame::read(window, geometry) else {
                            return Err(
                                "native window geometry did not settle at its anchored frame"
                                    .into(),
                            );
                        };
                        tokio::time::sleep(CLAMP_STABILITY_POLL).await;
                        if self.motion_generation.load(Ordering::Acquire) != generation {
                            return Err("window surface superseded".into());
                        }
                        let Ok((second, _)) = window_frame::read(window, geometry) else {
                            return Err(
                                "native window geometry did not settle at its anchored frame"
                                    .into(),
                            );
                        };
                        let stable = (second.width - first.width).abs() <= 1.0
                            && (second.height - first.height).abs() <= 1.0
                            && (second.center().0 - first.center().0).abs() <= 0.5
                            && (second.center().1 - first.center().1).abs() <= 0.5;
                        let usable =
                            second.width >= MIN_WINDOW_WIDTH && second.height >= MIN_WINDOW_HEIGHT;
                        if stable && usable {
                            tracing::warn!(
                                generation,
                                requested_width = frame.width,
                                requested_height = frame.height,
                                actual_width = second.width,
                                actual_height = second.height,
                                "window sizing: settled at a WM-clamped frame"
                            );
                            break;
                        }
                        return Err(
                            "native window geometry did not settle at its anchored frame".into(),
                        );
                    }
                    clock.tick().await;
                }
                tracing::debug!(
                    generation,
                    width = geometry.width,
                    height = geometry.height,
                    center_x = frame.center().0,
                    center_y = frame.center().1,
                    "window sizing: settled"
                );
                return match presentation {
                    Some(presentation) => presentation.finish().await,
                    None => Ok(()),
                };
            }
        }
    }

    fn permits_persist(&self, geometry: WindowGeometry) -> bool {
        !self.applying_programmatic.load(Ordering::Acquire)
            && self.surface.load(Ordering::Acquire) == SURFACE_READY
            && !self
                .last_programmatic
                .lock()
                .unwrap()
                .is_some_and(|size| size.matches(geometry))
    }
}

fn observed_geometry(window: &Window<tauri::Wry>) -> Option<WindowGeometry> {
    let size = window
        .inner_size()
        .ok()?
        .to_logical::<f64>(window.scale_factor().ok()?);
    Some(WindowGeometry::new(size.width, size.height))
}

/// All animation frames are excluded. A delayed configure event must also
/// match the actual resting size, so an intermediate size cannot become memory.
pub(crate) fn handle_window_event(
    window: &Window<tauri::Wry>,
    event: &WindowEvent,
    state: &Arc<WindowSizingState>,
) {
    let WindowEvent::Resized(physical) = event else {
        return;
    };
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    let size = physical.to_logical::<f64>(scale);
    let geometry = WindowGeometry::new(size.width, size.height);
    if !geometry.is_usable()
        || !observed_geometry(window).is_some_and(|actual| actual.matches(geometry))
    {
        return;
    }
    let generation = {
        let _running = state.motion.lock().unwrap();
        if !state.permits_persist(geometry) {
            return;
        }
        // Once a real user resize departs the final programmatic size, the
        // user may also resize back to that size and expect it to be remembered.
        *state.last_programmatic.lock().unwrap() = None;
        state.persist_generation.fetch_add(1, Ordering::AcqRel) + 1
    };
    let state = Arc::clone(state);
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(PERSIST_DEBOUNCE_MS));
        let actual = observed_geometry(&window);
        let _running = state.motion.lock().unwrap();
        if state.persist_generation.load(Ordering::Acquire) == generation
            && state.permits_persist(geometry)
            && actual.is_some_and(|actual| actual.matches(geometry))
        {
            save_geometry(geometry);
        }
    });
}

#[cfg(feature = "acceptance-webdriver")]
#[derive(Debug, Clone, Copy)]
struct AcceptancePlacement {
    monitor_x: f64,
    monitor_width: f64,
    slot: u32,
    count: u32,
}

#[cfg(feature = "acceptance-webdriver")]
impl AcceptancePlacement {
    fn x(self, width: f64) -> Result<f64, String> {
        if self.count == 0
            || self.slot >= self.count
            || !width.is_finite()
            || width <= 0.0
            || width > self.monitor_width
        {
            return Err("acceptance window slot or observed frame width is invalid".into());
        }
        let ratio = if self.count == 1 {
            0.5
        } else {
            f64::from(self.slot) / f64::from(self.count - 1)
        };
        Ok(self.monitor_x + (self.monitor_width - width) * ratio)
    }

    fn anchored_frame(
        self,
        current: super::window_motion::Frame,
        target: super::window_motion::Frame,
    ) -> Result<super::window_motion::Frame, String> {
        if !current.width.is_finite()
            || current.width <= 0.0
            || !current.height.is_finite()
            || current.height <= 0.0
            || !current.x.is_finite()
            || !current.y.is_finite()
        {
            return Err("initial native window frame is not configured".into());
        }
        let anchor = self.x(target.width)? + target.width / 2.0;
        Ok(super::window_motion::Frame::around(
            (anchor, current.center().1),
            current.width,
            current.height,
        ))
    }
}

/// Slot placement runs once before surface motion. Linux records the slot
/// before visibility and applies it only after GTK configures the native frame.
#[cfg(feature = "acceptance-webdriver")]
pub(crate) fn initialize_acceptance_placement(
    window: &Window<tauri::Wry>,
    state: &WindowSizingState,
) -> Result<(), String> {
    let read = |key| -> Result<u32, String> {
        std::env::var(key)
            .map_err(|error| format!("{key}: {error}"))?
            .parse()
            .map_err(|error| format!("{key}: {error}"))
    };
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .ok_or("acceptance window has no monitor")?;
    let placement = AcceptancePlacement {
        monitor_x: f64::from(monitor.position().x) / monitor.scale_factor(),
        monitor_width: f64::from(monitor.size().width) / monitor.scale_factor(),
        slot: read("PT_ACCEPTANCE_WINDOW_SLOT")?,
        count: read("PT_ACCEPTANCE_WINDOW_COUNT")?,
    };
    state
        .placement
        .set(placement)
        .map_err(|_| "acceptance placement already initialized")?;
    #[cfg(not(target_os = "linux"))]
    {
        let ready = load_geometry().unwrap_or(WindowGeometry::new(
            DEFAULT_READY_WIDTH,
            DEFAULT_READY_HEIGHT,
        ));
        let (current, target) = window_frame::read(window, ready)?;
        window_frame::apply(
            window,
            placement.anchored_frame(current, target)?,
            (target.width - ready.width, target.height - ready.height),
            state,
            0,
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn ready_placement_uses_requested_size_with_previous_auth_frame() {
        let frame = window_frame::target_frame_size(
            WindowGeometry::new(DEFAULT_READY_WIDTH, DEFAULT_READY_HEIGHT),
            tauri::PhysicalSize::new(360, 640),
            tauri::PhysicalSize::new(360, 660),
            1.0,
        );
        assert_eq!(frame, tauri::LogicalSize::new(1200.0, 820.0));
        #[cfg(feature = "acceptance-webdriver")]
        {
            let placement = AcceptancePlacement {
                monitor_x: 0.0,
                monitor_width: 1920.0,
                slot: 0,
                count: 1,
            };
            assert_eq!(placement.x(frame.width).unwrap(), 360.0);
            assert!(placement.x(frame.width).unwrap() + frame.width <= 1920.0);
        }
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn auth_placement_preserves_scaled_decorations_from_ready_frame() {
        let frame = window_frame::target_frame_size(
            WindowGeometry::new(AUTH_WINDOW_WIDTH, AUTH_WINDOW_HEIGHT),
            tauri::PhysicalSize::new(2400, 1600),
            tauri::PhysicalSize::new(2416, 1640),
            2.0,
        );
        assert_eq!(frame, tauri::LogicalSize::new(368.0, 660.0));
    }

    #[test]
    fn geometry_validation() {
        assert_eq!(
            parse_geometry(r#"{"width":1280,"height":820}"#),
            Some(WindowGeometry::new(1280.0, 820.0))
        );
        assert_eq!(
            parse_geometry(r#"{"width":1280.0,"height":820.0}"#),
            Some(WindowGeometry::new(1280.0, 820.0))
        );
        for raw in [
            "not-json",
            r#"{"width":800}"#,
            r#"{"width":300,"height":800}"#,
            r#"{"width":800,"height":400}"#,
            r#"{"width":20000,"height":800}"#,
        ] {
            assert!(parse_geometry(raw).is_none());
        }
    }

    #[test]
    fn fit_geometry_shrinks_to_small_screens_and_keeps_minimum() {
        let preferred = WindowGeometry::new(DEFAULT_READY_WIDTH, DEFAULT_READY_HEIGHT);
        // 1366x768 laptop after decorations/panels leaves roughly 1320x700.
        let fitted = fit_geometry(preferred, 1320.0, 700.0);
        assert_eq!(fitted, WindowGeometry::new(1200.0, 700.0));

        // Height is the binding constraint on a 768p display: 800 -> fit.
        let short = fit_geometry(preferred, 1312.0, 690.0);
        assert_eq!(short.height(), 690.0);
        assert_eq!(short.width(), 1200.0);

        // A very small viewport never collapses below the usable minimum.
        let tiny = fit_geometry(preferred, 200.0, 300.0);
        assert_eq!(
            tiny,
            WindowGeometry::new(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        );

        // Large screens keep the preferred size.
        let large = fit_geometry(preferred, 1920.0, 1040.0);
        assert_eq!(large, preferred);
    }

    #[cfg(feature = "acceptance-webdriver")]
    #[test]
    fn acceptance_slots_preserve_auth_and_ready_sizes() {
        let first = AcceptancePlacement {
            monitor_x: 0.0,
            monitor_width: 1728.0,
            slot: 0,
            count: 2,
        };
        let last = AcceptancePlacement { slot: 1, ..first };
        assert_eq!(first.x(AUTH_WINDOW_WIDTH).unwrap(), 0.0);
        assert_eq!(last.x(AUTH_WINDOW_WIDTH).unwrap(), 1368.0);
        assert_eq!(last.x(DEFAULT_READY_WIDTH).unwrap(), 528.0);
        let single = AcceptancePlacement { count: 1, ..first };
        assert_eq!(single.x(AUTH_WINDOW_WIDTH).unwrap(), 684.0);
        assert!(AcceptancePlacement { count: 0, ..first }.x(360.0).is_err());
        assert!(AcceptancePlacement { slot: 2, ..first }.x(360.0).is_err());
        assert!(first.x(f64::NAN).is_err());
        assert!(first.x(1729.0).is_err());
    }

    #[cfg(feature = "acceptance-webdriver")]
    #[test]
    fn initial_placement_rejects_unconfigured_frames_and_preserves_native_height() {
        use super::super::window_motion::Frame;
        let placement = AcceptancePlacement {
            monitor_x: 0.0,
            monitor_width: 1920.0,
            slot: 0,
            count: 1,
        };
        let current = Frame {
            x: 780.0,
            y: 210.0,
            width: 360.0,
            height: 660.0,
        };
        let target = Frame::around(current.center(), 1200.0, 820.0);
        let anchored = placement.anchored_frame(current, target).unwrap();
        assert_eq!(anchored, current);
        assert_eq!(
            Frame::around(anchored.center(), target.width, target.height).y,
            130.0
        );
        for unconfigured in [
            Frame {
                width: 0.0,
                ..current
            },
            Frame {
                height: 0.0,
                ..current
            },
            Frame {
                x: f64::NAN,
                ..current
            },
        ] {
            assert!(placement.anchored_frame(unconfigured, target).is_err());
        }
        let last = AcceptancePlacement {
            slot: 1,
            count: 2,
            ..placement
        };
        let placed = last.anchored_frame(current, target).unwrap();
        assert_eq!(placed.center().0, 1320.0);
        assert_eq!(placed.center().1, current.center().1);
        assert_eq!(
            (placed.width, placed.height),
            (current.width, current.height)
        );
    }

    #[test]
    fn surface_constants_are_restorable() {
        assert!(WindowGeometry::new(AUTH_WINDOW_WIDTH, AUTH_WINDOW_HEIGHT).is_usable());
        assert!(WindowGeometry::new(DEFAULT_READY_WIDTH, DEFAULT_READY_HEIGHT).is_usable());
    }
    #[test]
    fn motion_and_its_final_events_never_enter_size_memory() {
        let state = WindowSizingState::default();
        let intermediate = WindowGeometry::new(780.0, 720.0);
        let ready = WindowGeometry::new(1200.0, 800.0);
        state.surface.store(SURFACE_READY, Ordering::Release);
        state.applying_programmatic.store(true, Ordering::Release);
        for size in [intermediate, ready, ready] {
            assert!(!state.permits_persist(size));
        }
        *state.last_programmatic.lock().unwrap() = Some(ready);
        state.applying_programmatic.store(false, Ordering::Release);
        assert!(!state.permits_persist(ready));
        assert!(state.permits_persist(WindowGeometry::new(1100.0, 760.0)));
        state.surface.store(SURFACE_AUTH, Ordering::Release);
        assert!(!state.permits_persist(intermediate));
    }
}
