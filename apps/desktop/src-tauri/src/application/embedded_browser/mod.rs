//! Device-local native browser backend. Browser session identity and control
//! leases remain owned by `application::browser`; this module owns only native
//! views, page execution and geometry. No browser view exposes the Tauri bridge.

mod geometry;
mod navigation;
pub(crate) use navigation::NavigationTicket;
pub(crate) use navigation::NavigationOutcome;
pub(crate) use geometry::ViewportBounds;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod delegates;
#[cfg(target_os = "macos")]
mod input;
#[cfg(target_os = "macos")]
mod dialogs;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageState {
    pub url: String,
    pub title: String,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub loading: bool,
    pub navigation_id: u64,
    pub document_revision: u64,
    pub navigation_finished: bool,
    pub navigation_error: Option<String>,
    pub error: Option<String>,
    pub crashed: bool,
    pub navigation_outcomes: Vec<NavigationOutcome>,
}

#[derive(Clone)]
pub(crate) struct NativeTab {
    pub app: AppHandle,
    pub session_id: String,
    pub tab_id: String,
}

impl NativeTab {
    pub(crate) async fn create(app: AppHandle, session_id: String, tab_id: String)
        -> Result<PendingNativeTab, String>
    {
        let tab = Self { app, session_id, tab_id };
        let pending = PendingNativeTab { tab, armed: true };
        #[cfg(target_os = "macos")]
        macos::create(pending.tab.clone()).await?;
        #[cfg(not(target_os = "macos"))]
        return Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into());
        #[allow(unreachable_code)]
        Ok(pending)
    }

    pub(crate) async fn state(&self) -> Result<PageState, String> {
        #[cfg(target_os = "macos")]
        return macos::state(self.clone()).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn navigate(&self, url: String) -> Result<NavigationTicket, String> {
        let parsed = reqwest::Url::parse(&url).map_err(|_| "BROWSER_INVALID_ARGUMENT: invalid URL")?;
        if !matches!(parsed.scheme(), "http" | "https") && url != "about:blank" {
            return Err("BROWSER_INVALID_ARGUMENT: browser URL scheme is not allowed".into());
        }
        #[cfg(target_os = "macos")]
        return macos::navigate(self.clone(), url).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn history(&self, action: String) -> Result<Option<NavigationTicket>, String> {
        #[cfg(target_os = "macos")]
        return macos::history(self.clone(), action).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn evaluate(&self, script: String) -> Result<String, String> {
        #[cfg(target_os = "macos")]
        return macos::evaluate(self.clone(), script).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn screenshot(&self) -> Result<Vec<u8>, String> {
        #[cfg(target_os = "macos")]
        return macos::screenshot(self.clone()).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn dialog(&self, action: String, id: Option<String>, text: Option<String>)
        -> Result<serde_json::Value, String>
    {
        #[cfg(target_os = "macos")]
        return macos::dialog(self.clone(), action, id, text).await;
        #[cfg(not(target_os = "macos"))]
        Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
    }

    pub(crate) async fn close(&self) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return macos::close(self.clone()).await;
        #[cfg(not(target_os = "macos"))]
        Ok(())
    }
}

/// Armed across the allocation await and disarmed only after registry insertion.
/// Drop schedules cleanup by identity; AppKit objects never leave the main thread.
pub(crate) struct PendingNativeTab { pub tab: NativeTab, armed: bool }

impl PendingNativeTab {
    pub(crate) fn commit(mut self) {
        self.armed = false;
    }
}

impl Drop for PendingNativeTab {
    fn drop(&mut self) {
        if !self.armed { return; }
        let tab = self.tab.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = tab.close().await {
                // The native store table retains failed cleanup for shutdown/retry.
                use tauri::Emitter;
                let _ = tab.app.emit("embedded-browser://event", serde_json::json!({
                    "sessionId": tab.session_id, "tabId": tab.tab_id,
                    "kind": "cleanup-error", "error": error,
                }));
            }
        });
    }
}

pub(crate) fn host_available() -> bool {
    #[cfg(target_os = "macos")]
    return macos::host_available();
    #[cfg(not(target_os = "macos"))]
    false
}

pub(crate) async fn shutdown(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return macos::shutdown(app).await;
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewportInput {
    pub session_id: String,
    pub tab_id: String,
    pub owner: String,
    pub revision: u64,
    pub bounds: ViewportBounds,
}

#[tauri::command]
pub(crate) async fn embedded_browser_set_bounds(app: AppHandle, input: ViewportInput)
    -> Result<(), String>
{
    input.bounds.validate()?;
    // Geometry cannot create a view or resurrect a removed session.
    crate::application::browser::inspect(&input.session_id).await
        .map_err(|e| format!("{}: {}", e.code, e.message))?;
    #[cfg(target_os = "macos")]
    return macos::set_bounds(app, input).await;
    #[cfg(not(target_os = "macos"))]
    Err("BROWSER_HOST_UNAVAILABLE: native browser requires macOS".into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DetachInput {
    pub session_id: String,
    pub tab_id: String,
    pub owner: String,
    pub revision: u64,
}

#[tauri::command]
pub(crate) async fn embedded_browser_detach(app: AppHandle, input: DetachInput)
    -> Result<(), String>
{
    #[cfg(target_os = "macos")]
    return macos::detach(app, input).await;
    #[cfg(not(target_os = "macos"))]
    Ok(())
}
