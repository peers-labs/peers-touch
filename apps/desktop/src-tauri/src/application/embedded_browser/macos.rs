//! macOS Slice-0 spike: embed a real WKWebView over the React viewport slot.
//!
//! All AppKit/WebKit objects are main-thread only. The Tauri `with_webview`
//! closure runs on the main thread; bounds/close commands hop to the main
//! thread via `run_on_main_thread` and touch the thread-local surface.

use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::NSView;
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString, NSURL, NSURLRequest};
use objc2_web_kit::{WKWebView, WKWebViewConfiguration};
use tokio::sync::oneshot;

struct SpikeSurface {
    web: Retained<WKWebView>,
    parent: Retained<NSView>,
}

thread_local! {
    static SPIKE: RefCell<Option<SpikeSurface>> = const { RefCell::new(None) };
}

/// Convert a CSS top-origin rectangle (logical points) to an AppKit
/// bottom-origin frame inside a non-flipped superview.
fn frame_in_parent(parent_height: f64, x: f64, y: f64, width: f64, height: f64) -> NSRect {
    let origin_y = parent_height - (y + height);
    NSRect::new(
        NSPoint::new(x, origin_y),
        NSSize::new(width, height),
    )
}

fn create_on_main(
    platform: &tauri::webview::PlatformWebview,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    url: &str,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("embedded spike: main-thread marker unavailable")?;

    // Mirror window_presentation.rs: retain Tauri's own WKWebView to reach its
    // AppKit superview (the container that hosts the React surface).
    let tao_web = unsafe { Retained::retain(platform.inner().cast::<WKWebView>()) }
        .ok_or("embedded spike: Tauri supplied a null WKWebView")?;
    let parent = unsafe { tao_web.superview() }
        .ok_or("embedded spike: Tauri WKWebView has no superview")?;

    let parent_height = parent.bounds().size.height;
    let frame = frame_in_parent(parent_height, x, y, width, height);

    let configuration = unsafe { WKWebViewConfiguration::new(mtm) };
    // WKWebView is `MainThreadOnly`; allocation uses the MainThreadOnly alloc(mtm).
    let spike = unsafe {
        WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), frame, &configuration)
    };

    parent.addSubview(&spike);

    let ns_url = NSURL::URLWithString(&NSString::from_str(url))
        .ok_or_else(|| format!("embedded spike: invalid url {url}"))?;
    let request = NSURLRequest::requestWithURL(&ns_url);
    unsafe {
        spike.loadRequest(&request);
    }

    SPIKE.with(|cell| {
        *cell.borrow_mut() = Some(SpikeSurface {
            web: spike,
            parent: parent.clone(),
        });
    });
    Ok(())
}

pub async fn open(
    webview: tauri::WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    url: String,
) -> Result<(), String> {
    let (tx, rx) = oneshot::channel::<Result<(), String>>();
    webview
        .with_webview(move |platform| {
            let result = create_on_main(&platform, x, y, width, height, &url);
            let _ = tx.send(result);
        })
        .map_err(|error| format!("embedded spike: with_webview failed: {error}"))?;

    tokio::time::timeout(std::time::Duration::from_secs(5), rx)
        .await
        .map_err(|_| "embedded spike: open timed out".to_string())?
        .map_err(|_| "embedded spike: open callback cancelled".to_string())??;
    Ok(())
}

pub fn set_bounds(
    webview: tauri::WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    webview
        .run_on_main_thread(move || {
            SPIKE.with(|cell| {
                if let Some(surface) = cell.borrow().as_ref() {
                    let parent_height = surface.parent.bounds().size.height;
                    let frame = frame_in_parent(parent_height, x, y, width, height);
                    surface.web.setFrame(frame);
                }
            });
        })
        .map_err(|error| format!("embedded spike: set_bounds dispatch failed: {error}"))
}

pub fn close(webview: tauri::WebviewWindow) -> Result<(), String> {
    webview
        .run_on_main_thread(move || {
            SPIKE.with(|cell| {
                if let Some(surface) = cell.borrow_mut().take() {
                    surface.web.removeFromSuperview();
                }
            });
        })
        .map_err(|error| format!("embedded spike: close dispatch failed: {error}"))
}
