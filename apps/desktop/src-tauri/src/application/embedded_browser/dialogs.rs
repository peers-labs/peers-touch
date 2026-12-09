//! WebKit completion blocks and AppKit sheets stay on the main thread.
//! A dialog is answered exactly once, by native input or the leased Agent.
use std::{cell::RefCell, collections::HashMap};
use block2::RcBlock;
use objc2::{rc::Retained, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSAlertSecondButtonReturn, NSTextField, NSWindow};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
use serde_json::{json, Value};
use tauri::Emitter;
use super::NativeTab;

struct Pending {
    tab: NativeTab,
    kind: &'static str,
    message: String,
    origin: String,
    sheet: Option<(Retained<NSAlert>, Retained<NSWindow>, Option<Retained<NSTextField>>)>,
    answer: Box<dyn FnOnce(bool, Option<String>)>,
}
thread_local! {
    static PENDING: RefCell<HashMap<String, Pending>> = RefCell::default();
    static POLICY: RefCell<HashMap<(String, String), (bool, Option<String>)>> = RefCell::default();
    static RECENT: RefCell<HashMap<(String, String), Vec<Value>>> = RefCell::default();
}

pub(super) fn present(
    tab: NativeTab, kind: &'static str, message: String, origin: String,
    default: Option<String>, parent: Option<Retained<NSWindow>>,
    answer: impl FnOnce(bool, Option<String>) + 'static,
) {
    let id = ulid::Ulid::new().to_string();
    if parent.is_none() {
        // An Agent tool must not deadlock its Turn on a page modal. A leased
        // tool may arm one response beforehand; otherwise dismiss and report.
        let policy = POLICY.with(|cell| cell.borrow_mut().remove(&(tab.session_id.clone(), tab.tab_id.clone())))
            .unwrap_or((false, None));
        remember(&tab, json!({ "id": id, "type": kind, "message": message, "origin": origin,
            "handled": true, "accepted": policy.0 }));
        answer(policy.0, policy.1);
        return;
    }
    let sheet = parent.map(|parent| {
        let mtm = MainThreadMarker::new().expect("WebKit dialog on main thread");
        let alert = NSAlert::new(mtm);
        alert.setMessageText(&NSString::from_str(&origin));
        alert.setInformativeText(&NSString::from_str(&message));
        alert.addButtonWithTitle(&NSString::from_str("OK"));
        if kind != "alert" { alert.addButtonWithTitle(&NSString::from_str("Cancel")); }
        let field = (kind == "prompt").then(|| {
            let field = NSTextField::initWithFrame(NSTextField::alloc(mtm),
                NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(320.0, 24.0)));
            field.setStringValue(&NSString::from_str(default.as_deref().unwrap_or_default()));
            alert.setAccessoryView(Some(&field));
            field
        });
        (alert, parent, field)
    });
    PENDING.with(|cell| cell.borrow_mut().insert(id.clone(), Pending {
        tab: tab.clone(), kind, message: message.clone(), origin: origin.clone(),
        sheet: sheet.clone(), answer: Box::new(answer),
    }));
    let _ = tab.app.emit("embedded-browser://event", json!({
        "sessionId": tab.session_id, "tabId": tab.tab_id, "kind": "dialog",
        "dialog": { "id": id, "type": kind, "message": message, "origin": origin },
    }));
    if let Some((alert, parent, _)) = sheet {
        let callback = RcBlock::new(move |code: isize| {
            let pending = PENDING.with(|cell| cell.borrow_mut().remove(&id));
            if let Some(pending) = pending {
                let text = pending.sheet.as_ref().and_then(|(_, _, field)| field.as_ref())
                    .map(|field| field.stringValue().to_string());
                let accept = code == NSAlertFirstButtonReturn;
                remember(&pending.tab, json!({ "id": id, "type": pending.kind, "message": pending.message,
                    "origin": pending.origin, "handled": true, "accepted": accept }));
                (pending.answer)(accept, text);
            }
        });
        alert.beginSheetModalForWindow_completionHandler(&parent, Some(&callback));
    }
}

pub(super) fn query(tab: &NativeTab) -> Value {
    let pending = PENDING.with(|cell| cell.borrow().iter()
        .filter(|(_, pending)| pending.tab.session_id == tab.session_id && pending.tab.tab_id == tab.tab_id)
        .map(|(id, pending)| json!({
            "id": id, "type": pending.kind, "message": pending.message, "origin": pending.origin,
        })).collect::<Vec<_>>());
    let recent = RECENT.with(|cell| cell.borrow().get(&(tab.session_id.clone(), tab.tab_id.clone()))
        .cloned().unwrap_or_default());
    json!({ "pending": pending, "recent": recent })
}

fn remember(tab: &NativeTab, value: Value) {
    RECENT.with(|cell| {
        let mut table = cell.borrow_mut();
        let records = table.entry((tab.session_id.clone(), tab.tab_id.clone())).or_default();
        records.push(value);
        if records.len() > 20 { records.remove(0); }
    });
}

pub(super) fn arm(tab: &NativeTab, accept: bool, text: Option<String>) {
    POLICY.with(|cell| cell.borrow_mut().insert((tab.session_id.clone(), tab.tab_id.clone()), (accept, text)));
}

pub(super) fn respond(tab: &NativeTab, id: &str, accept: bool, text: Option<String>) -> Result<(), String> {
    let pending = PENDING.with(|cell| {
        let mut table = cell.borrow_mut();
        let pending = table.get(id).ok_or("BROWSER_DIALOG_STALE: dialog already answered")?;
        if pending.tab.session_id != tab.session_id || pending.tab.tab_id != tab.tab_id {
            return Err("BROWSER_INVALID_ARGUMENT: dialog belongs to another tab");
        }
        Ok(table.remove(id).expect("dialog checked above"))
    })?;
    if let Some((alert, parent, _)) = &pending.sheet {
        parent.endSheet_returnCode(&alert.window(),
            if accept { NSAlertFirstButtonReturn } else { NSAlertSecondButtonReturn });
    }
    remember(&pending.tab, json!({ "id": id, "type": pending.kind, "message": pending.message,
        "origin": pending.origin, "handled": true, "accepted": accept }));
    (pending.answer)(accept, text);
    Ok(())
}

pub(super) fn cancel_tab(tab: &NativeTab) {
    let ids = PENDING.with(|cell| cell.borrow().iter()
        .filter(|(_, pending)| pending.tab.session_id == tab.session_id && pending.tab.tab_id == tab.tab_id)
        .map(|(id, _)| id.clone()).collect::<Vec<_>>());
    for id in ids { let _ = respond(tab, &id, false, None); }
    POLICY.with(|cell| cell.borrow_mut().remove(&(tab.session_id.clone(), tab.tab_id.clone())));
    RECENT.with(|cell| cell.borrow_mut().remove(&(tab.session_id.clone(), tab.tab_id.clone())));
}
