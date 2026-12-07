//! AppKit resizes before WebKit publishes its new backing surface. Present
//! the original live HTML veil at fixed scale and at the content center.
//! This owns pixels only; window_sizing owns motion and HTML owns all layout.
use super::window_sizing::{WindowGeometry, WindowSizingState};
use std::sync::Arc;
use tauri::Window;

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use block2::RcBlock;
    use objc2::{rc::Retained, AnyThread, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSAutoresizingMaskOptions, NSBitmapImageRep, NSColor, NSImage, NSImageAlignment,
        NSImageScaling, NSImageView, NSView,
    };
    use objc2_foundation::{NSError, NSPoint, NSRect, NSSize};
    use objc2_quartz_core::CALayer;
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;
    use tauri::Manager;
    use tokio::sync::oneshot;

    // AppKit objects never cross threads. The async owner holds only a label
    // and cancellation fence; the existing native motion generation fences
    // both live-view layout and cleanup.
    struct Surface {
        generation: u64,
        web: Retained<WKWebView>,
        parent: Retained<NSView>,
        host: Retained<NSView>,
        layer: Retained<CALayer>,
        background: Option<Retained<NSColor>>,
        wants_layer: bool,
        autoresizing: NSAutoresizingMaskOptions,
        preparing: Option<Retained<NSImageView>>,
        frozen: bool,
    }

    thread_local! {
        static SURFACES: RefCell<HashMap<String, Surface>> = RefCell::default();
    }

    #[derive(Clone)]
    struct Capture {
        window: Window<tauri::Wry>,
        state: Arc<WindowSizingState>,
        generation: u64,
        active: Arc<AtomicBool>,
        target: WindowGeometry,
    }

    impl Capture {
        fn current(&self) -> bool {
            self.active.load(Ordering::Acquire)
                && self.state.motion_generation.load(Ordering::Acquire) == self.generation
        }

        async fn snapshot(&self, begin_live: bool) -> Result<(), String> {
            let webview = self
                .window
                .get_webview_window(self.window.label())
                .ok_or("window presentation: webview unavailable")?;
            let capture = self.clone();
            let (send, receive) = oneshot::channel();
            webview
                .with_webview(move |platform| {
                    if !capture.current() {
                        let _ = send.send(Err("window surface superseded".into()));
                        return;
                    }
                    // Tauri's PlatformWebview exposes this retained WKWebView on
                    // the main thread. The completion block retains no raw handle.
                    let web = unsafe { Retained::retain(platform.inner().cast::<WKWebView>()) }
                        .expect("Tauri supplied a null WKWebView");
                    let mtm = MainThreadMarker::new().expect("WebKit snapshot off main thread");
                    let configuration = unsafe { WKSnapshotConfiguration::new(mtm) };
                    unsafe { configuration.setAfterScreenUpdates(true) };
                    let send = Mutex::new(Some(send));
                    let callback = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                        let result = if !capture.current() {
                            Err("window surface superseded".into())
                        } else if !error.is_null() {
                            Err(format!(
                                "window presentation: {}",
                                unsafe { &*error }.localizedDescription()
                            ))
                        } else if let Some(image) = unsafe { Retained::retain(image) } {
                            if begin_live {
                                present_live(&capture, &web, &image)
                            } else {
                                Ok(())
                            }
                        } else {
                            Err("window presentation: empty WebKit snapshot".into())
                        };
                        if let Some(send) = send.lock().unwrap().take() {
                            let _ = send.send(result);
                        }
                    });
                    unsafe {
                        (&*platform.inner().cast::<WKWebView>())
                            .takeSnapshotWithConfiguration_completionHandler(
                                Some(&configuration),
                                &callback,
                            );
                    }
                })
                .map_err(|error| error.to_string())?;
            // Never wait on the main thread or strand fixed-size layout over
            // the HTML retry. The guard cancels late callbacks on every error.
            tokio::time::timeout(Duration::from_millis(1000), receive)
                .await
                .map_err(|_| "window presentation: WebKit paint timed out".to_string())?
                .map_err(|_| "window presentation: snapshot callback lost".to_string())?
        }

        async fn thaw(&self) -> Result<(), String> {
            let key = self.window.label().to_string();
            let generation = self.generation;
            let (send, receive) = oneshot::channel();
            self.window
                .run_on_main_thread(move || {
                    SURFACES.with(|surfaces| {
                        if let Some(surface) = surfaces.borrow_mut().get_mut(&key) {
                            if surface.generation == generation {
                                restore_webview(surface);
                            }
                        }
                    });
                    let _ = send.send(());
                })
                .map_err(|error| error.to_string())?;
            tokio::time::timeout(Duration::from_millis(350), receive)
                .await
                .map_err(|_| "window presentation: layout restore timed out".to_string())?
                .map_err(|_| "window presentation: layout restore callback lost".to_string())
        }

        async fn reveal(&self) -> Result<(), String> {
            let capture = self.clone();
            let (send, receive) = oneshot::channel();
            self.window
                .run_on_main_thread(move || {
                    let result = if !capture.current() {
                        Err("window surface superseded".to_string())
                    } else {
                        SURFACES.with(|surfaces| {
                            if let Some(surface) =
                                surfaces.borrow_mut().get_mut(capture.window.label())
                            {
                                if surface.generation == capture.generation {
                                    if let Some(preparing) = surface.preparing.take() {
                                        preparing.removeFromSuperview();
                                    }
                                }
                            }
                        });
                        Ok(())
                    };
                    let _ = send.send(result);
                })
                .map_err(|error| error.to_string())?;
            tokio::time::timeout(Duration::from_millis(350), receive)
                .await
                .map_err(|_| "window presentation: reveal timed out".to_string())?
                .map_err(|_| "window presentation: reveal callback lost".to_string())?
        }

        async fn remove(&self) -> Result<(), String> {
            let key = self.window.label().to_string();
            let generation = self.generation;
            let (send, receive) = oneshot::channel();
            self.window
                .run_on_main_thread(move || {
                    remove(&key, generation);
                    let _ = send.send(());
                })
                .map_err(|error| error.to_string())?;
            tokio::time::timeout(Duration::from_millis(350), receive)
                .await
                .map_err(|_| "window presentation: cleanup timed out".to_string())?
                .map_err(|_| "window presentation: cleanup callback lost".to_string())
        }
    }

    fn present_live(
        capture: &Capture,
        web: &Retained<WKWebView>,
        image: &NSImage,
    ) -> Result<(), String> {
        // Called only from WKWebView's main-thread completion handler.
        SURFACES.with(|surfaces| {
            let mut surfaces = surfaces.borrow_mut();
            let key = capture.window.label().to_string();
            if surfaces
                .get(&key)
                .is_some_and(|surface| surface.generation != capture.generation)
            {
                if let Some(mut previous) = surfaces.remove(&key) {
                    restore(&mut previous);
                }
            }
            if !surfaces.contains_key(&key) {
                let parent =
                    unsafe { web.superview() }.ok_or("window presentation: view detached")?;
                // Sample the blank edge of the original veil. Native expansion
                // therefore consumes the actual theme, not a second palette.
                let data = image
                    .TIFFRepresentation()
                    .ok_or("window presentation: bitmap unavailable")?;
                let bitmap = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &data)
                    .ok_or("window presentation: bitmap decode failed")?;
                let color = bitmap
                    .colorAtX_y(0, bitmap.pixelsHigh() / 2)
                    .ok_or("window presentation: background unavailable")?;
                let wants_layer = parent.wantsLayer();
                let background = parent
                    .layer()
                    .and_then(|layer| layer.backgroundColor())
                    .map(|color| {
                        NSColor::colorWithCGColor(&color)
                            .ok_or("window presentation: original background unavailable")
                    })
                    .transpose()?;
                parent.setWantsLayer(true);
                let Some(layer) = parent.layer() else {
                    parent.setWantsLayer(wants_layer);
                    return Err("window presentation: layer unavailable".into());
                };
                layer.setBackgroundColor(Some(&color.CGColor()));
                let mtm = MainThreadMarker::new().expect("AppKit preparation off main thread");
                let bounds = parent.bounds();
                let host = NSView::initWithFrame(
                    NSView::alloc(mtm),
                    NSRect::new(
                        NSPoint::new(
                            bounds.origin.x + (bounds.size.width - capture.target.width()) / 2.0,
                            bounds.origin.y + (bounds.size.height - capture.target.height()) / 2.0,
                        ),
                        NSSize::new(capture.target.width(), capture.target.height()),
                    ),
                );
                host.setWantsLayer(true);
                host.setAutoresizingMask(
                    NSAutoresizingMaskOptions::ViewMinXMargin
                        | NSAutoresizingMaskOptions::ViewMaxXMargin
                        | NSAutoresizingMaskOptions::ViewMinYMargin
                        | NSAutoresizingMaskOptions::ViewMaxYMargin,
                );
                parent.addSubview(&host);
                // Prepare the destination backing size while the native window
                // is still stationary. The last complete HTML picture covers
                // this paint gap only; it is removed before the spring starts.
                let preparing = NSImageView::imageViewWithImage(image, mtm);
                preparing.setFrame(parent.bounds());
                preparing.setAutoresizingMask(
                    NSAutoresizingMaskOptions::ViewWidthSizable
                        | NSAutoresizingMaskOptions::ViewHeightSizable,
                );
                preparing.setImageAlignment(NSImageAlignment::AlignCenter);
                preparing.setImageScaling(NSImageScaling::ScaleNone);
                preparing.setWantsLayer(true);
                preparing
                    .layer()
                    .expect("AppKit image layer unavailable")
                    .setBackgroundColor(Some(&color.CGColor()));
                parent.addSubview(&preparing);
                // Moving WKWebView itself also queues compositor geometry and
                // can lag native bounds. Keep its frame constant inside an
                // AppKit holder; only the holder's margins change during motion.
                let autoresizing = web.autoresizingMask();
                web.setAutoresizingMask(NSAutoresizingMaskOptions::empty());
                host.addSubview(web);
                web.setFrame(NSRect::new(
                    NSPoint::new(0.0, 0.0),
                    NSSize::new(capture.target.width(), capture.target.height()),
                ));
                surfaces.insert(
                    key,
                    Surface {
                        generation: capture.generation,
                        web: web.clone(),
                        parent,
                        host,
                        layer,
                        background,
                        wants_layer,
                        autoresizing,
                        preparing: Some(preparing),
                        frozen: true,
                    },
                );
            }
            Ok(())
        })
    }

    fn restore_webview(surface: &mut Surface) {
        if !surface.frozen {
            return;
        }
        surface.parent.addSubview(&surface.web);
        // At successful handback this is already the final frame. Avoid
        // another WebKit backing resize; cancellation still restores it.
        if surface.web.frame() != surface.parent.bounds() {
            surface.web.setFrame(surface.parent.bounds());
        }
        surface.web.setAutoresizingMask(surface.autoresizing);
        surface.host.removeFromSuperview();
        surface.frozen = false;
    }

    fn restore(surface: &mut Surface) {
        restore_webview(surface);
        surface.layer.setBackgroundColor(
            surface
                .background
                .as_ref()
                .map(|color| color.CGColor())
                .as_deref(),
        );
        surface.parent.setWantsLayer(surface.wants_layer);
        if let Some(preparing) = surface.preparing.take() {
            preparing.removeFromSuperview();
        }
    }

    fn remove(key: &str, generation: u64) {
        SURFACES.with(|surfaces| {
            let mut surfaces = surfaces.borrow_mut();
            if surfaces
                .get(key)
                .is_some_and(|surface| surface.generation == generation)
            {
                if let Some(mut surface) = surfaces.remove(key) {
                    restore(&mut surface);
                }
            }
        });
    }

    pub(crate) struct Presentation {
        capture: Capture,
    }

    impl Presentation {
        pub(crate) async fn begin(
            window: &Window<tauri::Wry>,
            state: &Arc<WindowSizingState>,
            generation: u64,
            target: WindowGeometry,
        ) -> Result<Self, String> {
            let capture = Capture {
                window: window.clone(),
                state: state.clone(),
                generation,
                active: Arc::new(AtomicBool::new(true)),
                target,
            };
            let presentation = Self { capture };
            presentation.capture.snapshot(true).await?;
            presentation.capture.snapshot(false).await?;
            presentation.capture.snapshot(false).await?;
            presentation.capture.reveal().await?;
            Ok(presentation)
        }

        pub(crate) async fn finish(self) -> Result<(), String> {
            self.capture.thaw().await?;
            // Screen-update snapshots are paint barriers only; the original
            // HTML and its compositor animation remain live throughout.
            self.capture.snapshot(false).await?;
            self.capture.snapshot(false).await?;
            self.capture.active.store(false, Ordering::Release);
            self.capture.remove().await
        }
    }

    impl Drop for Presentation {
        fn drop(&mut self) {
            self.capture.active.store(false, Ordering::Release);
            let key = self.capture.window.label().to_string();
            let generation = self.capture.generation;
            let _ = self
                .capture
                .window
                .run_on_main_thread(move || remove(&key, generation));
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) use macos::Presentation;

#[cfg(not(target_os = "macos"))]
pub(crate) struct Presentation;

#[cfg(not(target_os = "macos"))]
impl Presentation {
    pub(crate) async fn begin(
        _window: &Window<tauri::Wry>,
        _state: &Arc<WindowSizingState>,
        _generation: u64,
        _target: WindowGeometry,
    ) -> Result<Self, String> {
        Ok(Self)
    }
    pub(crate) async fn finish(self) -> Result<(), String> {
        Ok(())
    }
}
