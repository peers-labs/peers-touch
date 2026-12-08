//! Embedded native browser (D11).
//!
//! Slice-0 is a minimal macOS spike that hosts a real `WKWebView` child over
//! the React viewport slot. The `#[tauri::command]` entry points live here so
//! the generated command companions resolve at `application::embedded_browser`
//! (the path registered in `main.rs`); platform mechanics live in `macos.rs`.
//! The full `EmbeddedBrowserHost` + debug bridge replaces this spike later.

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn embedded_spike_open(
    webview: tauri::WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    url: String,
) -> Result<(), String> {
    macos::open(webview, x, y, width, height, url).await
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn embedded_spike_set_bounds(
    webview: tauri::WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    macos::set_bounds(webview, x, y, width, height)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn embedded_spike_close(webview: tauri::WebviewWindow) -> Result<(), String> {
    macos::close(webview)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn embedded_spike_open(
    _webview: tauri::WebviewWindow,
    _x: f64,
    _y: f64,
    _width: f64,
    _height: f64,
    _url: String,
) -> Result<(), String> {
    Err("embedded browser spike is currently macOS-only".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn embedded_spike_set_bounds(
    _webview: tauri::WebviewWindow,
    _x: f64,
    _y: f64,
    _width: f64,
    _height: f64,
) -> Result<(), String> {
    Err("embedded browser spike is currently macOS-only".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn embedded_spike_close(_webview: tauri::WebviewWindow) -> Result<(), String> {
    Err("embedded browser spike is currently macOS-only".into())
}
