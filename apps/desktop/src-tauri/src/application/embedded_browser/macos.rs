//! All retained AppKit objects live in this main-thread table. Async callers
//! carry only ids, so no WebKit object is sent across threads.

use std::{cell::RefCell, collections::HashMap, sync::Mutex, time::Duration};
use block2::RcBlock;
use objc2::{rc::Retained, runtime::{AnyObject, ProtocolObject}, AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSView};
use objc2_foundation::{NSDictionary, NSError, NSOperatingSystemVersion, NSProcessInfo, NSPoint, NSRect, NSSize, NSString, NSURL, NSURLRequest, NSUUID};
use objc2_web_kit::{WKContentWorld, WKNavigation, WKSnapshotConfiguration, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use super::{delegates::BrowserDelegate, geometry::ViewportAttachment, input::{self, InputMonitor}, navigation::{NavigationIdentities, NavigationState}, DetachInput, NativeTab, NavigationTicket, PageState, ViewportInput};

pub(super) struct Surface {
    pub web: Retained<WKWebView>,
    pub parent: Retained<NSView>,
    pub shell: Retained<WKWebView>,
    // WebKit retains delegates weakly.
    _delegate: Retained<BrowserDelegate>,
    _input: InputMonitor,
    store_id: Retained<NSUUID>,
    attachment: ViewportAttachment,
    crashed: bool,
    last_state: PageState,
    navigation: NavigationState,
    navigation_objects: NavigationIdentities<Retained<WKNavigation>>,
    page_error: Option<String>,
}

thread_local! {
    static SURFACES: RefCell<HashMap<(String, String), Surface>> = RefCell::default();
    // Survives removal of the final view until WebKit confirms deletion.
    static STORES: RefCell<HashMap<String, (Retained<NSUUID>, bool)>> = RefCell::default();
}

fn key(tab: &NativeTab) -> (String, String) { (tab.session_id.clone(), tab.tab_id.clone()) }

pub(super) fn host_available() -> bool {
    NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
        majorVersion: 14, minorVersion: 0, patchVersion: 0,
    })
}

pub(super) fn page_state(web: &WKWebView) -> PageState {
    unsafe {
        PageState {
            url: web.URL().and_then(|url| url.absoluteString()).map(|url| url.to_string()).unwrap_or_else(|| "about:blank".into()),
            title: web.title().map(|title| title.to_string()).unwrap_or_default(),
            can_go_back: web.canGoBack(), can_go_forward: web.canGoForward(),
            loading: web.isLoading(),
            ..PageState::default()
        }
    }
}

pub(super) fn tab_state(tab: &NativeTab) -> Result<PageState, String> {
    SURFACES.with(|cell| {
        let table = cell.borrow();
        let surface = table.get(&key(tab)).ok_or("BROWSER_INVALID_ARGUMENT: native tab is closed")?;
        Ok(surface_state(surface))
    })
}

fn surface_state(surface: &Surface) -> PageState {
    let mut state = page_state(&surface.web);
    state.navigation_id = surface.navigation.id;
    state.document_revision = surface.navigation.document_revision;
    state.navigation_finished = surface.navigation.finished;
    state.navigation_error = surface.navigation.error.clone();
    state.error = surface.page_error.clone();
    state.crashed = surface.crashed;
    state.navigation_outcomes = surface.navigation.outcomes.iter().cloned().collect();
    state
}

fn start_navigation(surface: &mut Surface, navigation: Retained<WKNavigation>) -> u64 {
    let id = surface.navigation_objects.track(Retained::as_ptr(&navigation) as usize, navigation);
    surface.navigation.started(id);
    surface.navigation_objects.retain_observable(&surface.navigation);
    id
}

pub(super) fn navigation_event(tab: &NativeTab, navigation: &WKNavigation, kind: &str, error: Option<String>) {
    SURFACES.with(|cell| {
        let mut table = cell.borrow_mut();
        let Some(surface) = table.get_mut(&key(tab)) else { return; };
        let id = if kind == "loading" {
            let Some(retained) = (unsafe { Retained::retain(navigation as *const WKNavigation as *mut WKNavigation) }) else { return; };
            start_navigation(surface, retained)
        } else {
            let Some(id) = surface.navigation_objects.find(navigation as *const WKNavigation as usize) else { return; };
            id
        };
        match kind {
            "loading" => {}
            "committed" => {
                surface.navigation.committed(id);
            }
            "navigation" => {
                surface.navigation.finished(id);
                if surface.navigation.id == id && surface.navigation.committed {
                    surface.page_error = None;
                    surface.crashed = false;
                }
            }
            "failed" => {
                let error = error.unwrap_or_else(|| "Navigation failed".into());
                if surface.navigation.id == id { surface.page_error = Some(error.clone()); }
                surface.navigation.failed(id, error);
            }
            _ => {}
        }
        surface.navigation_objects.retain_observable(&surface.navigation);
    });
}

async fn dispatch<T: Send + 'static>(app: &AppHandle, action: impl FnOnce() -> Result<T, String> + Send + 'static)
    -> Result<T, String>
{
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        if !tx.is_closed() { let _ = tx.send(action()); }
    }).map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(10), rx).await
        .map_err(|_| "BROWSER_EXECUTION_FAILED: native dispatch timed out".to_string())?
        .map_err(|_| "BROWSER_EXECUTION_FAILED: native callback cancelled".to_string())?
}

fn web_for(tab: &NativeTab) -> Result<Retained<WKWebView>, String> {
    SURFACES.with(|cell| cell.borrow().get(&key(tab)).map(|s| s.web.clone()))
        .ok_or_else(|| "BROWSER_INVALID_ARGUMENT: native tab is closed".into())
}

pub(super) async fn create(tab: NativeTab) -> Result<(), String> {
    if !host_available() {
        return Err("BROWSER_HOST_UNAVAILABLE: embedded browser requires macOS 14 or later".into());
    }
    let watched = tab.clone();
    let window = tab.app.get_webview_window("main").ok_or("BROWSER_HOST_UNAVAILABLE: main window unavailable")?;
    let (tx, rx) = oneshot::channel();
    window.with_webview(move |platform| {
        if tx.is_closed() { return; }
        let result: Result<(), String> = (|| {
            let mtm = MainThreadMarker::new().ok_or("BROWSER_HOST_UNAVAILABLE: not on main thread")?;
            let shell = unsafe { Retained::retain(platform.inner().cast::<WKWebView>()) }
                .ok_or("BROWSER_HOST_UNAVAILABLE: null shell view")?;
            let parent = unsafe { shell.superview() }.ok_or("BROWSER_HOST_UNAVAILABLE: shell parent unavailable")?;
            let config = unsafe { WKWebViewConfiguration::new(mtm) };
            let store_id = STORES.with(|cell| {
                let mut stores = cell.borrow_mut();
                let (id, deleting) = stores.entry(tab.session_id.clone()).or_insert_with(|| (NSUUID::UUID(), false));
                if *deleting { return Err("BROWSER_CLEANUP_PENDING: session data store is closing"); }
                Ok(id.clone())
            })?;
            // macOS 14+: WebKit owns this persistent, UUID-scoped data store.
            // It is never the shell/user-default store.
            let store = unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&store_id, mtm) };
            unsafe { config.setWebsiteDataStore(&store) };
            let source = NSString::from_str(&format!(
                "(() => {{ const __ptDocumentStart = true; {} }})()", include_str!("page_bridge.js")));
            let script = unsafe { WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                WKUserScript::alloc(mtm), &source, WKUserScriptInjectionTime::AtDocumentStart, false) };
            unsafe { config.userContentController().addUserScript(&script) };
            insert_surface(tab.clone(), parent, shell, &config, store_id)?;
            Ok(())
        })();
        let _ = tx.send(result);
    }).map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "BROWSER_EXECUTION_FAILED: create callback cancelled".to_string())??;
    watch(watched);
    Ok(())
}

fn insert_surface(tab: NativeTab, parent: Retained<NSView>, shell: Retained<WKWebView>,
    config: &WKWebViewConfiguration, store_id: Retained<NSUUID>) -> Result<Retained<WKWebView>, String>
{
    let mtm = MainThreadMarker::new().ok_or("BROWSER_HOST_UNAVAILABLE: not on main thread")?;
    let web = unsafe { WKWebView::initWithFrame_configuration(
        WKWebView::alloc(mtm), NSRect::new(NSPoint::new(-2000.0, 0.0), NSSize::new(960.0, 720.0)), config) };
    let delegate = BrowserDelegate::new(mtm, tab.clone());
    unsafe {
        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    }
    web.setHidden(true);
    let monitor = input::install(tab.clone(), web.clone())?;
    parent.addSubview(&web);
    SURFACES.with(|cell| cell.borrow_mut().insert(key(&tab), Surface {
        web: web.clone(), parent, shell, _delegate: delegate, _input: monitor, store_id,
        attachment: ViewportAttachment::default(), crashed: false, last_state: PageState::default(),
        navigation: NavigationState::default(),
        navigation_objects: NavigationIdentities::default(),
        page_error: None,
    }));
    Ok(web)
}

pub(super) fn create_popup(parent_tab: &NativeTab, config: &WKWebViewConfiguration)
    -> Result<Retained<WKWebView>, String>
{
    let (parent, shell, store_id) = SURFACES.with(|cell| cell.borrow().get(&key(parent_tab))
        .map(|surface| (surface.parent.clone(), surface.shell.clone(), surface.store_id.clone())))
        .ok_or("BROWSER_INVALID_ARGUMENT: popup parent is closed")?;
    let tab = NativeTab { app: parent_tab.app.clone(), session_id: parent_tab.session_id.clone(),
        tab_id: format!("tab-{}", ulid::Ulid::new()) };
    let web = insert_surface(tab.clone(), parent, shell, config, store_id)?;
    if let Err(error) = crate::application::browser::register_native_popup(tab.clone()) {
        SURFACES.with(|cell| cell.borrow_mut().remove(&key(&tab)));
        web.removeFromSuperview();
        return Err(error);
    }
    watch(tab.clone());
    let _ = tab.app.emit("embedded-browser://event", serde_json::json!({
        "sessionId": tab.session_id, "tabId": parent_tab.tab_id,
        "kind": "popup", "newTabId": tab.tab_id,
    }));
    Ok(web)
}

fn watch(watched: NativeTab) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let tab = watched.clone();
            let result = dispatch(&watched.app, move || {
                SURFACES.with(|cell| {
                    let mut table = cell.borrow_mut();
                    let Some(surface) = table.get_mut(&key(&tab)) else { return Ok(false); };
                    if surface.attachment.expired() || surface.crashed { surface.web.setHidden(true); }
                    let state = surface_state(surface);
                    if state != surface.last_state {
                        let navigation = state.url != surface.last_state.url;
                        crate::application::browser::native_page_event(&tab, state.clone(), navigation);
                        surface.last_state = state;
                    }
                    Ok(true)
                })
            }).await;
            if !matches!(result, Ok(true)) { break; }
        }
    });
}

pub(super) async fn state(tab: NativeTab) -> Result<PageState, String> {
    dispatch(&tab.app.clone(), move || tab_state(&tab)).await
}

pub(super) async fn navigate(tab: NativeTab, url: String) -> Result<NavigationTicket, String> {
    dispatch(&tab.app.clone(), move || {
        let web = web_for(&tab)?;
        let revision = tab_state(&tab)?.document_revision;
        let url = NSURL::URLWithString(&NSString::from_str(&url)).ok_or("BROWSER_INVALID_ARGUMENT: invalid URL")?;
        let navigation = unsafe { web.loadRequest(&NSURLRequest::requestWithURL(&url)) }
            .ok_or("BROWSER_EXECUTION_FAILED: navigation did not start")?;
        let id = SURFACES.with(|cell| {
            let mut table = cell.borrow_mut();
            let surface = table.get_mut(&key(&tab)).ok_or("BROWSER_INVALID_ARGUMENT: native tab is closed")?;
            Ok::<_, String>(start_navigation(surface, navigation))
        })?;
        Ok(NavigationTicket { id, document_revision: revision })
    }).await
}

pub(super) async fn history(tab: NativeTab, action: String) -> Result<Option<NavigationTicket>, String> {
    dispatch(&tab.app.clone(), move || {
        let web = web_for(&tab)?;
        let revision = tab_state(&tab)?.document_revision;
        let navigation = unsafe { match action.as_str() {
            "back" => web.goBack(),
            "forward" => web.goForward(),
            "reload" => web.reload(),
            "stop" => { web.stopLoading(); None },
            _ => return Err("BROWSER_INVALID_ARGUMENT: unknown history action".into()),
        } };
        Ok(navigation.map(|navigation| {
            let id = SURFACES.with(|cell| {
                let mut table = cell.borrow_mut();
                let surface = table.get_mut(&key(&tab)).expect("dispatched live native tab");
                start_navigation(surface, navigation)
            });
            NavigationTicket { id, document_revision: revision }
        }))
    }).await
}

pub(super) async fn evaluate(tab: NativeTab, script: String) -> Result<String, String> {
    let (tx, rx) = oneshot::channel();
    let app = tab.app.clone();
    app.run_on_main_thread(move || {
        if tx.is_closed() { return; }
        let web = match web_for(&tab) {
            Ok(web) => web, Err(error) => { let _ = tx.send(Err(error)); return; }
        };
        let tx = Mutex::new(Some(tx));
        // callAsyncJavaScript awaits the function result in this exact page.
        // Callers encode JSON into a string, avoiding arbitrary objc casts.
        let callback = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let result = if let Some(error) = unsafe { error.as_ref() } {
                Err(format!("BROWSER_EXECUTION_FAILED: {}", error.localizedDescription()))
            } else if value.is_null() {
                Ok("null".into())
            } else {
                let object = unsafe { &*value };
                match object.downcast_ref::<NSString>() {
                    Some(text) => Ok(text.to_string()),
                    None => Err("BROWSER_EXECUTION_FAILED: script did not return a string".into()),
                }
            };
            if let Some(tx) = tx.lock().expect("native evaluation callback").take() { let _ = tx.send(result); }
        });
        let mtm = MainThreadMarker::new().expect("native evaluation on main thread");
        let encoded = serde_json::to_string(&script).expect("script string encodes");
        unsafe {
            web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&format!("return await (0, eval)({encoded});")), None, None,
                &WKContentWorld::pageWorld(mtm), Some(&callback));
        }
    }).map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(15), rx).await
        .map_err(|_| "BROWSER_EXECUTION_FAILED: page evaluation timed out".to_string())?
        .map_err(|_| "BROWSER_EXECUTION_FAILED: evaluation callback cancelled".to_string())?
}

pub(super) async fn set_bounds(app: AppHandle, input: ViewportInput) -> Result<(), String> {
    dispatch(&app, move || {
        SURFACES.with(|cell| {
            let mut table = cell.borrow_mut();
            let id = (input.session_id, input.tab_id);
            let s = table.get_mut(&id).ok_or("BROWSER_INVALID_ARGUMENT: native tab is closed")?;
            if !s.attachment.update(input.owner, input.revision) { return Ok(()); }
            let b = input.bounds;
            let y = if s.shell.isFlipped() { b.y } else { s.shell.bounds().size.height - b.y - b.height };
            let frame = s.shell.convertRect_toView(NSRect::new(NSPoint::new(b.x, y), NSSize::new(b.width, b.height)), Some(&s.parent));
            s.web.setFrame(frame);
            s.web.setHidden(!b.shown() || s.crashed);
            if b.shown() && !s.crashed {
                for (other, surface) in table.iter() {
                    if other != &id { surface.web.setHidden(true); }
                }
            }
            Ok(())
        })
    }).await
}

pub(super) async fn detach(app: AppHandle, input: DetachInput) -> Result<(), String> {
    dispatch(&app, move || {
        SURFACES.with(|cell| {
            if let Some(s) = cell.borrow_mut().get_mut(&(input.session_id, input.tab_id)) {
                if s.attachment.detach(&input.owner, input.revision) { s.web.setHidden(true); }
            }
        });
        Ok(())
    }).await
}

pub(super) async fn screenshot(tab: NativeTab) -> Result<Vec<u8>, String> {
    let (tx, rx) = oneshot::channel();
    tab.app.clone().run_on_main_thread(move || {
        if tx.is_closed() { return; }
        let web = match web_for(&tab) { Ok(web) => web, Err(error) => { let _ = tx.send(Err(error)); return; } };
        if web.isHidden() { let _ = tx.send(Err("BROWSER_VIEWPORT_HIDDEN: reveal the task tab before capturing".into())); return; }
        let mtm = MainThreadMarker::new().expect("native snapshot on main thread");
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        unsafe { config.setAfterScreenUpdates(true) };
        let tx = Mutex::new(Some(tx));
        let callback = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let result = (|| {
                if let Some(error) = unsafe { error.as_ref() } { return Err(error.localizedDescription().to_string()); }
                let image = unsafe { image.as_ref() }.ok_or("BROWSER_EXECUTION_FAILED: empty snapshot")?;
                let tiff = image.TIFFRepresentation().ok_or("BROWSER_EXECUTION_FAILED: snapshot has no TIFF")?;
                let bitmap = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff).ok_or("BROWSER_EXECUTION_FAILED: snapshot decode failed")?;
                let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
                    .ok_or("BROWSER_EXECUTION_FAILED: PNG encode failed")?;
                Ok(png.to_vec())
            })();
            if let Some(tx) = tx.lock().expect("native snapshot callback").take() { let _ = tx.send(result); }
        });
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(Some(&config), &callback) };
    }).map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(10), rx).await
        .map_err(|_| "BROWSER_EXECUTION_FAILED: snapshot timed out".to_string())?
        .map_err(|_| "BROWSER_EXECUTION_FAILED: snapshot callback cancelled".to_string())?
}

pub(super) async fn close(tab: NativeTab) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    tab.app.clone().run_on_main_thread(move || {
        super::dialogs::cancel_tab(&tab);
        let surface = SURFACES.with(|cell| cell.borrow_mut().remove(&key(&tab)));
        if let Some(surface) = surface {
            unsafe { surface.web.stopLoading(); surface.web.setNavigationDelegate(None); surface.web.setUIDelegate(None); }
            surface.web.removeFromSuperview();
        }
        let last_tab = SURFACES.with(|cell| !cell.borrow().keys().any(|(session, _)| session == &tab.session_id));
        if !last_tab { let _ = tx.send(Ok(())); return; }
        let store_id = STORES.with(|cell| {
            let mut stores = cell.borrow_mut();
            let Some((id, deleting)) = stores.get_mut(&tab.session_id) else { return Ok(None); };
            if *deleting { return Err("BROWSER_CLEANUP_PENDING: WebKit deletion is in progress"); }
            *deleting = true;
            Ok(Some(id.clone()))
        });
        let store_id = match store_id {
            Ok(Some(id)) => id,
            Ok(None) => { let _ = tx.send(Ok(())); return; },
            Err(error) => { let _ = tx.send(Err(error.into())); return; },
        };
        let mtm = MainThreadMarker::new().expect("native teardown on main thread");
        let tx = Mutex::new(Some(tx));
        let callback = RcBlock::new(move |error: *mut NSError| {
            let result = unsafe { error.as_ref() }.map(|e| Err(e.localizedDescription().to_string())).unwrap_or(Ok(()));
            STORES.with(|cell| {
                let mut stores = cell.borrow_mut();
                if result.is_ok() { stores.remove(&tab.session_id); }
                else if let Some((_, deleting)) = stores.get_mut(&tab.session_id) { *deleting = false; }
            });
            if let Some(tx) = tx.lock().expect("native cleanup callback").take() { let _ = tx.send(result); }
        });
        unsafe { WKWebsiteDataStore::removeDataStoreForIdentifier_completionHandler(&store_id, &callback, mtm) };
    }).map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(10), rx).await
        .map_err(|_| "BROWSER_EXECUTION_FAILED: data store cleanup timed out".to_string())?
        .map_err(|_| "BROWSER_EXECUTION_FAILED: cleanup callback cancelled".to_string())?
}

pub(super) async fn dialog(tab: NativeTab, action: String, id: Option<String>, text: Option<String>)
    -> Result<serde_json::Value, String>
{
    dispatch(&tab.app.clone(), move || {
        web_for(&tab)?;
        if action != "list" {
            if !matches!(action.as_str(), "accept" | "dismiss") {
                return Err("BROWSER_INVALID_ARGUMENT: unknown dialog action".into());
            }
            if let Some(id) = id {
                super::dialogs::respond(&tab, &id, action == "accept", text)?;
            } else {
                super::dialogs::arm(&tab, action == "accept", text);
                return Ok(serde_json::json!({ "armed": true, "accept": action == "accept" }));
            }
        }
        Ok(serde_json::json!({ "dialogs": super::dialogs::query(&tab) }))
    }).await
}

pub(super) fn mark_crashed(tab: &NativeTab) {
    SURFACES.with(|cell| {
        if let Some(surface) = cell.borrow_mut().get_mut(&key(tab)) {
            surface.crashed = true;
            surface.page_error = Some("Browser page process terminated; reload this tab.".into());
            surface.web.setHidden(true);
        }
    });
}

/// Also drains cancelled creations which never reached the browser registry.
pub(super) async fn shutdown(app: AppHandle) -> Result<(), String> {
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        let inventory = dispatch(&app, || {
            let mut tabs = SURFACES.with(|cell| cell.borrow().keys().cloned().collect::<Vec<_>>());
            STORES.with(|cell| {
                for session in cell.borrow().keys() {
                    if !tabs.iter().any(|(id, _)| id == session) {
                        tabs.push((session.clone(), "cleanup".into()));
                    }
                }
            });
            Ok(tabs)
        }).await?;
        if inventory.is_empty() { return Ok(()); }
        for (session_id, tab_id) in inventory {
            let tab = NativeTab { app: app.clone(), session_id, tab_id };
            if let Err(error) = close(tab).await {
                if !error.contains("BROWSER_CLEANUP_PENDING") { return Err(error); }
            }
        }
        if std::time::Instant::now() >= deadline {
            return Err("BROWSER_CLEANUP_PENDING: native inventory has not drained".into());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}
