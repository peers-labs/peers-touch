use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use sha2::{Digest, Sha256};
use windows::core::HSTRING;
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};

use super::{notification_tapped, NativeNotificationRoute};

static ACTIVE: OnceLock<Mutex<HashMap<String, ToastNotification>>> = OnceLock::new();

pub(super) fn post(app: &tauri::AppHandle, route: NativeNotificationRoute) -> Result<(), String> {
    let app_id = app.config().identifier.clone();
    let xml = XmlDocument::new().map_err(|error| error.to_string())?;
    let sound = if route.play_sound {
        ""
    } else {
        "<audio silent=\"true\"/>"
    };
    xml.LoadXml(&HSTRING::from(format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual>{sound}</toast>",
        escape(&route.title), escape(&route.body),
    ))).map_err(|error| error.to_string())?;
    let toast =
        ToastNotification::CreateToastNotification(&xml).map_err(|error| error.to_string())?;
    let key = hex::encode(&Sha256::digest(route.notification_id.as_bytes())[..8]);
    toast
        .SetTag(&HSTRING::from(&key))
        .map_err(|error| error.to_string())?;
    let app = app.clone();
    let activated_key = key.clone();
    toast
        .Activated(&TypedEventHandler::new(move |_, _| {
            notification_tapped(&app, &route);
            remove(&activated_key);
            Ok(())
        }))
        .map_err(|error| error.to_string())?;
    let dismissed_key = key.clone();
    toast
        .Dismissed(&TypedEventHandler::new(move |_, _| {
            remove(&dismissed_key);
            Ok(())
        }))
        .map_err(|error| error.to_string())?;
    let failed_key = key.clone();
    toast
        .Failed(&TypedEventHandler::new(move |_, _| {
            remove(&failed_key);
            Ok(())
        }))
        .map_err(|error| error.to_string())?;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))
        .map_err(|error| error.to_string())?;
    ACTIVE
        .get_or_init(Default::default)
        .lock()
        .map_err(|error| error.to_string())?
        .insert(key.clone(), toast.clone());
    if let Err(error) = notifier.Show(&toast) {
        remove(&key);
        return Err(error.to_string());
    }
    // Notification Center may retain the toast after the banner disappears.
    // Release the in-process action receiver after a bounded interval.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        let _ = notifier.Hide(&toast);
        remove(&key);
    });
    Ok(())
}

fn remove(key: &str) {
    if let Some(active) = ACTIVE.get() {
        if let Ok(mut active) = active.lock() {
            active.remove(key);
        }
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
