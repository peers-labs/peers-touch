//! Native desktop surface integration: user notifications and dock / taskbar
//! unread badge.
//!
//! These are side-effect-only wrappers over platform frameworks. Routing and
//! focus / mute gating live in the UI projection; this layer turns an already
//! decided intent into OS effects. Platforms without an implementation return
//! an error the UI can ignore.

/// Routing payload for one native user notification.
#[derive(Debug, Clone)]
pub(crate) struct NativeNotificationRoute {
    /// Stable id; reusing it replaces the previous notification.
    pub notification_id: String,
    pub title: String,
    pub body: String,
    /// Conversation ULID to open when the notification is tapped.
    pub session_ulid: Option<String>,
    /// Whitelisted in-app navigation target (defense in depth; final routing
    /// is owned by the UI).
    pub target: Option<String>,
    /// Notification center thread identifier for grouping / collapse.
    pub group_key: Option<String>,
    /// Whether to play the default sound (false for muted conversations).
    pub play_sound: bool,
}

/// Install native notification delivery and tap handling. Best effort: on
/// platforms without an implementation this is a successful no-op.
pub fn init_notifications(app: &tauri::AppHandle<tauri::Wry>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        crate::application::macos_user_notifications::init(app.clone())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

/// Show one native user notification. Returns an error on platforms without a
/// backend so callers can degrade silently.
pub fn post_notification(
    app: &tauri::AppHandle<tauri::Wry>,
    route: NativeNotificationRoute,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        crate::application::macos_user_notifications::post(route)
    }
    #[cfg(target_os = "linux")]
    {
        let mut notification = notify_rust::Notification::new();
        notification
            .appname("Peers Touch")
            .summary(&route.title)
            .body(&route.body)
            .action("default", "Open")
            .timeout(10_000);
        if !route.play_sound {
            notification.hint(notify_rust::Hint::SuppressSound(true));
        }
        let handle = notification.show().map_err(|error| error.to_string())?;
        let app = app.clone();
        // The original notification handle owns its action subscription. Bound
        // its lifetime even when the desktop server ignores banner expiration.
        tauri::async_runtime::spawn(async move {
            let received = tokio::time::timeout(std::time::Duration::from_secs(60),
                handle.wait_for_action_async(|response| {
                    if matches!(response, notify_rust::NotificationResponse::Default)
                        || matches!(response, notify_rust::NotificationResponse::Action(action) if action == "default") {
                        notification_tapped(&app, &route);
                    }
                })).await;
            if received.is_err() {
                handle.close_async().await;
            }
        });
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        windows_notification::post(app, route)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        let _ = route;
        Err("native user notifications are unavailable on this platform".to_string())
    }
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
fn notification_tapped(app: &tauri::AppHandle<tauri::Wry>, route: &NativeNotificationRoute) {
    crate::application::tray::restore_main_window(app);
    if let Err(error) = crate::application::host_events::emit_notification_tap(
        app,
        Some(route.notification_id.clone()),
        route.session_ulid.clone(),
        route.target.clone(),
    ) {
        tracing::warn!(error = %error, "failed to emit native notification tap");
    }
}

#[cfg(target_os = "windows")]
mod windows_notification;
/// Map an unread-conversation count to a dock badge label. A zero count
/// clears the badge; any positive count renders as its decimal form.
pub(crate) fn dock_badge_label(count: u64) -> Option<String> {
    (count > 0).then(|| count.to_string())
}

/// Set the dock badge to the unread-conversation count (zero clears it).
#[cfg(target_os = "macos")]
pub fn set_dock_badge(count: u64) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    use objc2_foundation::NSString;

    let label = dock_badge_label(count);
    // AppKit dock-tile mutation is required on the main thread; the caller
    // (a Tauri command worker) is not guaranteed to be running there. Only the
    // plain `String` crosses the thread boundary — AppKit objects are created
    // and touched exclusively on the main thread.
    dispatch2::DispatchQueue::main().exec_async(move || {
        let Some(marker) = MainThreadMarker::new() else {
            tracing::warn!("dock badge: main thread marker unavailable");
            return;
        };
        let ns_label = label.as_deref().map(NSString::from_str);
        let tile = NSApplication::sharedApplication(marker).dockTile();
        tile.setBadgeLabel(ns_label.as_deref());
    });
}

/// Taskbar / dock badge is macOS-only for now; other platforms ignore it.
#[cfg(not(target_os = "macos"))]
pub fn set_dock_badge(_count: u64) {}

#[cfg(test)]
mod tests {
    use super::dock_badge_label;

    #[test]
    fn zero_clears_the_badge() {
        assert_eq!(dock_badge_label(0), None);
    }

    #[test]
    fn positive_count_renders_decimal_label() {
        assert_eq!(dock_badge_label(1), Some("1".to_string()));
        assert_eq!(dock_badge_label(42), Some("42".to_string()));
    }
}
