//! A temporary menu-bar projection of the original task-scoped native owners.
use tauri::Manager;
#[cfg(target_os = "macos")]
use std::{collections::{HashMap, HashSet}, sync::{Mutex, OnceLock, Arc}};

#[cfg(target_os = "macos")]
const ID: &str = "peers-touch-computer-use";
#[cfg(target_os = "macos")]
type Target = (String, String, &'static str);
#[cfg(target_os = "macos")]
static TARGETS: OnceLock<Mutex<HashMap<String, Target>>> = OnceLock::new();
#[cfg(target_os = "macos")]
static FINGERPRINT: OnceLock<Mutex<String>> = OnceLock::new();

#[cfg(target_os = "macos")]
pub(crate) fn sync(app: &tauri::AppHandle) {
    use crate::{application::computer_use, state::AppState};
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        tracing::warn!("computer-use menu state is unavailable");
        return;
    };
    let actors: HashSet<_> = state.sessions.snapshot_all().into_iter()
        .filter(|b| !b.window_label.starts_with("computer-use-")).map(|b| b.actor.ptid).collect();
    let actor_count = actors.len();
    let mut entries = Vec::new();
    for actor in actors {
        match computer_use::snapshots(&actor) {
            Ok(snapshots) => {
                for snapshot in snapshots {
                    if menu_present(&snapshot) {
                        entries.push((actor.clone(), snapshot));
                    }
                }
            }
            Err(error) => tracing::warn!(%error, "computer-use menu snapshot read failed"),
        }
    }
    entries.sort_by(|a, b| (&a.0, &a.1.session_ref).cmp(&(&b.0, &b.1.session_ref)));
    let fingerprint = serde_json::to_string(&entries).unwrap_or_default();
    let Ok(mut previous) = FINGERPRINT.get_or_init(|| Mutex::new(String::new())).lock() else { return };
    if *previous == fingerprint { return; }
    *previous = fingerprint;
    drop(previous);
    tracing::debug!(actor_count, entry_count = entries.len(),
        states = ?entries.iter().map(|entry| entry.1.state.as_str()).collect::<Vec<_>>(),
        "computer-use menu projection queued");
    let queued_app = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        let result = update(&queued_app, entries);
        if let Err(error) = result {
            if let Ok(mut fingerprint) = FINGERPRINT.get().unwrap().lock() { fingerprint.clear(); }
            tracing::warn!(%error, "computer-use menu projection failed");
        }
    }) { tracing::warn!(%error, "computer-use menu projection queue failed"); }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn sync(_: &tauri::AppHandle) {}

#[cfg(target_os = "macos")]
fn update(app: &tauri::AppHandle, entries: Vec<(String, crate::application::computer_use::ComputerUseSnapshot)>)
    -> Result<(), String> {
    use tauri::{menu::{Menu, MenuItem, PredefinedMenuItem}, tray::TrayIconBuilder};
    let targets = TARGETS.get_or_init(|| Mutex::new(HashMap::new()));
    if entries.is_empty() {
        let removed = app.remove_tray_by_id(ID).is_some();
        tracing::debug!(removed, "computer-use menu projection cleared");
        targets.lock().map_err(|_| "COMPUTER_MENU_LOCK_FAILED")?.clear();
        return Ok(());
    }
    let menu = Menu::new(app).map_err(|e| e.to_string())?;
    let mut mapping = HashMap::new();
    for (actor, snapshot) in &entries {
        let current = current_tool(&snapshot.state, &snapshot.tool_name);
        let context = format!("{} · {} · {}", snapshot.app_name, state_label(&snapshot.state), current);
        let context = MenuItem::new(app, context, false, None::<&str>).map_err(|e| e.to_string())?;
        menu.append(&context).map_err(|e| e.to_string())?;
        if !snapshot.window_title.is_empty() {
            menu.append(&MenuItem::new(app, &snapshot.window_title, false, None::<&str>)
                .map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        }
        if let Some(error) = &snapshot.error {
            menu.append(&MenuItem::new(app, error, false, None::<&str>)
                .map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        }
        for (action, text) in [
            ("mirror", "查看镜像"),
            ("pause", if snapshot.state == "paused" { "继续" } else { "暂停" }),
            ("return", "返回任务"), ("stop", "停止"),
        ] {
            // The session reference is immutable, so an old open menu cannot
            // silently redirect an action to a different task.
            let id = format!("cua-{}-{action}", snapshot.session_ref);
            let enabled = action_enabled(&snapshot.state, action);
            if enabled { mapping.insert(id.clone(), (actor.clone(), snapshot.session_ref.clone(), action)); }
            let item = MenuItem::with_id(app, id, text, enabled, None::<&str>).map_err(|e| e.to_string())?;
            menu.append(&item).map_err(|e| e.to_string())?;
        }
        menu.append(&PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    *targets.lock().map_err(|_| "COMPUTER_MENU_LOCK_FAILED")? = mapping;
    let title = if entries.len() == 1 && entries[0].1.state == "unavailable" { state_label("unavailable").to_owned() }
        else if entries.len() == 1 { current_tool(&entries[0].1.state, &entries[0].1.tool_name).to_owned() }
        else { format!("{} 个任务", entries.len()) };
    if let Some(tray) = app.tray_by_id(ID) {
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
        tray.set_title(Some(&title)).map_err(|e| e.to_string())?;
        tracing::debug!(entry_count = entries.len(), %title, rect = ?tray.rect(),
            "computer-use menu projection updated");
    } else {
        let tray = TrayIconBuilder::with_id(ID).icon(monitor_icon()).icon_as_template(true)
            .title(&title).tooltip("电脑操作").menu(&menu).show_menu_on_left_click(true)
            .on_menu_event(|app, event| {
                let target = TARGETS.get().and_then(|t| t.lock().ok()).and_then(|t| t.get(event.id().as_ref()).cloned());
                if let Some((actor, session_ref, action)) = target { invoke(app, &actor, &session_ref, action); }
            }).build(app).map_err(|e| e.to_string())?;
        tracing::debug!(entry_count = entries.len(), %title, rect = ?tray.rect(),
            "computer-use menu projection created");
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn invoke(app: &tauri::AppHandle, actor: &str, session_ref: &str, action: &str) {
    use crate::{application::computer_use, state::AppState};
    use std::sync::Arc;
    // An already-open native menu can outlive its state. Recheck original
    // ownership and action eligibility, without treating refusal as retirement.
    let current = computer_use::snapshots(actor).ok().and_then(|sessions|
        sessions.into_iter().find(|snapshot| snapshot.session_ref == session_ref));
    let Some(snapshot) = current.filter(menu_present) else { sync(app); return };
    if !action_enabled(&snapshot.state, action)
        || (matches!(action, "mirror" | "pause") && !computer_use::observation_allowed(actor, session_ref))
    { sync(app); return; }
    let result = match action {
        "mirror" => computer_use::mirror::open(app, actor, session_ref),
        "pause" => computer_use::snapshots(actor).and_then(|sessions| {
            let snapshot = sessions.iter().find(|s| s.session_ref == session_ref).ok_or("COMPUTER_SESSION_NOT_FOUND")?;
            computer_use::set_paused(actor, session_ref, snapshot.state != "paused")
        }),
        "return" => computer_use::snapshots(actor).and_then(|sessions| {
            let snapshot = sessions.iter().find(|s| s.session_ref == session_ref).ok_or("COMPUTER_SESSION_NOT_FOUND")?;
            let source = computer_use::window::source_session(app, actor)?;
            let original = app.get_webview_window(&source.window_label).ok_or("COMPUTER_ORIGINAL_WINDOW_UNAVAILABLE")?;
            computer_use::window::return_to_task(app, actor, &original.as_ref().window(), &snapshot.conversation_id)
        }),
        "stop" => {
            let result = computer_use::window::source_session(app, actor);
            if let Ok(source) = result {
                let state = app.state::<Arc<AppState>>().inner().clone();
                let app = app.clone();
                let actor = actor.to_owned();
                let session_ref = session_ref.to_owned();
                tauri::async_runtime::spawn_blocking(move || {
                    let result = computer_use::control::stop_request(&state, &actor, &session_ref, &source.jwt);
                    if let Some(value) = result.data.and_then(|d| serde_json::from_str::<serde_json::Value>(&d.status).ok()) {
                        computer_use::window::publish(&app, &actor, value);
                    }
                });
                Ok(())
            } else { result.map(|_| ()) }
        }
        _ => Err("COMPUTER_MENU_ACTION_UNKNOWN".into()),
    };
    if let Err(error) = result { tracing::warn!(%error, action, "computer-use menu action refused"); }
    sync(app);
}

#[cfg(target_os = "macos")]
fn monitor_icon() -> tauri::image::Image<'static> {
    let mut pixels = vec![0u8; 36 * 36 * 4];
    for y in 0..36 {
        for x in 0..36 {
            if ((5..31).contains(&x) && ((5..8).contains(&y) || (24..27).contains(&y)))
                || ((5..27).contains(&y) && ((5..8).contains(&x) || (28..31).contains(&x)))
                || ((16..20).contains(&x) && (27..31).contains(&y))
                || ((11..25).contains(&x) && (31..34).contains(&y)) {
                pixels[(y * 36 + x) * 4 + 3] = 255;
            }
        }
    }
    tauri::image::Image::new_owned(pixels, 36, 36)
}

#[cfg(any(target_os = "macos", test))]
fn menu_present(snapshot: &crate::application::computer_use::ComputerUseSnapshot) -> bool {
    !snapshot.app_name.is_empty() && snapshot.retirement_reason.is_none()
        && matches!(snapshot.state.as_str(), "ready" | "running" | "pausing" | "paused" | "unavailable")
}

#[cfg(any(target_os = "macos", test))]
fn action_enabled(state: &str, action: &str) -> bool {
    match action {
        "mirror" => matches!(state, "ready" | "running" | "pausing" | "paused"),
        "pause" => matches!(state, "ready" | "running" | "paused"),
        "stop" | "return" => matches!(state, "ready" | "running" | "pausing" | "paused" | "unavailable"),
        _ => false,
    }
}

#[cfg(any(target_os = "macos", test))]
fn state_label(state: &str) -> &str {
    match state { "running" => "正在操作", "pausing" => "正在暂停", "paused" => "已暂停",
        "unavailable" => "暂时无法操作", _ => "已连接" }
}
#[cfg(target_os = "macos")]
fn current_tool<'a>(state: &str, tool: &'a str) -> &'a str {
    if !matches!(state, "running" | "pausing") { return "暂无工具运行"; }
    match tool {
        "computer_observe" => "观察窗口", "computer_click" => "点击", "computer_type_text" => "输入文字",
        "computer_press_key" => "按键", "computer_hotkey" => "快捷键", "computer_scroll" => "滚动",
        "computer_drag" => "拖动", _ => tool,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::computer_use::ComputerUseSnapshot;

    #[test]
    fn recoverable_refusal_keeps_original_controls_and_failure() {
        let snapshot = ComputerUseSnapshot {
            session_ref: "original-session".into(), conversation_id: "original-topic".into(),
            turn_id: "original-turn".into(), attempt_id: "original-attempt".into(),
            state: "unavailable".into(), app_name: "TextEdit".into(), window_title: "Draft".into(),
            tool_name: "computer_type_text".into(), last_admitted_tool_call_id: "original-call".into(),
            error: Some("background_input_refused".into()), retirement_reason: None,
            action_outcome_unknown: false,
        };
        assert!(menu_present(&snapshot));
        assert_eq!(snapshot.error.as_deref(), Some("background_input_refused"));
        assert_eq!(state_label(&snapshot.state), "暂时无法操作");
        assert!(action_enabled(&snapshot.state, "stop"));
        assert!(action_enabled(&snapshot.state, "return"));
        assert!(!action_enabled(&snapshot.state, "mirror"));
        assert!(!action_enabled(&snapshot.state, "pause"));
        assert!(!menu_present(&ComputerUseSnapshot { state: "stopped".into(), ..snapshot.clone() }));
        assert!(!menu_present(&ComputerUseSnapshot { retirement_reason: Some("worker_shutdown".into()), ..snapshot }));
    }

    #[test]
    fn old_menu_actions_cannot_capture_or_pause_after_state_changes() {
        for state in ["unavailable", "stopping", "stopped", "stop_unconfirmed"] {
            assert!(!action_enabled(state, "mirror"));
            assert!(!action_enabled(state, "pause"));
        }
        assert!(!action_enabled("pausing", "pause"));
        assert!(action_enabled("paused", "pause"));
    }
}
