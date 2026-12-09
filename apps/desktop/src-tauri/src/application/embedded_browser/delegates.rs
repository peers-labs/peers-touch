//! Weak WebKit delegates are retained by the tab surface. Notifications carry
//! that exact tab identity; no callback can recreate a closed registry entry.

use objc2::{define_class, msg_send, rc::Retained, runtime::{Bool, NSObject, NSObjectProtocol}, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSError, NSString};
use objc2_web_kit::{WKFrameInfo, WKNavigation, WKNavigationAction, WKNavigationDelegate, WKUIDelegate, WKWebView, WKWebViewConfiguration, WKWindowFeatures};
use tauri::Emitter;
use super::NativeTab;

pub(super) struct DelegateContext { tab: NativeTab }

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "PTEmbeddedBrowserDelegate"]
    #[ivars = DelegateContext]
    pub(super) struct BrowserDelegate;

    unsafe impl NSObjectProtocol for BrowserDelegate {}
    unsafe impl WKUIDelegate for BrowserDelegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(&self, _web: &WKWebView, config: &WKWebViewConfiguration,
            action: &WKNavigationAction, _features: &WKWindowFeatures) -> Option<Retained<WKWebView>>
        {
            let url = unsafe { action.request().URL() }.and_then(|url| url.absoluteString())
                .map(|url| url.to_string()).unwrap_or_default();
            if !url.starts_with("https://") && !url.starts_with("http://") && url != "about:blank" {
                None
            } else {
                super::macos::create_popup(&self.ivars().tab, config).ok()
            }
        }
        #[unsafe(method(webViewDidClose:))]
        fn closed(&self, _web: &WKWebView) {
            let tab = self.ivars().tab.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(_control) = crate::application::browser::acquire_lifecycle_control(&tab.session_id).await {
                    let _ = crate::application::browser::close_tab(&tab.session_id, tab.tab_id).await;
                }
            });
        }
        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, web: &WKWebView, message: &NSString, frame: &WKFrameInfo,
            callback: &block2::DynBlock<dyn Fn()>)
        {
            let callback = callback.copy();
            self.dialog(web, "alert", message, frame, None, move |_, _| callback.call(()));
        }
        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(&self, web: &WKWebView, message: &NSString, frame: &WKFrameInfo,
            callback: &block2::DynBlock<dyn Fn(Bool)>)
        {
            let callback = callback.copy();
            self.dialog(web, "confirm", message, frame, None, move |accept, _| callback.call((Bool::new(accept),)));
        }
        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(&self, web: &WKWebView, message: &NSString, default: Option<&NSString>, frame: &WKFrameInfo,
            callback: &block2::DynBlock<dyn Fn(*mut NSString)>)
        {
            let callback = callback.copy();
            self.dialog(web, "prompt", message, frame, default.map(|text| text.to_string()), move |accept, text| {
                let text = accept.then(|| NSString::from_str(text.as_deref().unwrap_or_default()));
                callback.call((text.as_ref().map(|text| Retained::as_ptr(text) as *mut NSString).unwrap_or(std::ptr::null_mut()),));
            });
        }
    }
    unsafe impl WKNavigationDelegate for BrowserDelegate {
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            self.navigation(web, navigation, "loading", None);
        }
        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            self.navigation(web, navigation, "committed", None);
        }
        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            self.navigation(web, navigation, "navigation", None);
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(&self, web: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.navigation(web, navigation, "failed", Some(error.localizedDescription().to_string()));
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, web: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.navigation(web, navigation, "failed", Some(error.localizedDescription().to_string()));
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn crashed(&self, web: &WKWebView) {
            super::macos::mark_crashed(&self.ivars().tab);
            self.emit(web, "crashed", Some("Browser page process terminated; reload this tab.".into()));
        }
    }
);

impl BrowserDelegate {
    pub(super) fn new(mtm: MainThreadMarker, tab: NativeTab) -> Retained<Self> {
        let allocated = Self::alloc(mtm).set_ivars(DelegateContext { tab });
        unsafe { msg_send![super(allocated), init] }
    }

    fn dialog(&self, web: &WKWebView, kind: &'static str, message: &NSString, frame: &WKFrameInfo,
        default: Option<String>, answer: impl FnOnce(bool, Option<String>) + 'static)
    {
        let tab = self.ivars().tab.clone();
        let origin = unsafe { frame.request().URL() }.and_then(|url| url.host())
            .map(|host| host.to_string()).unwrap_or_else(|| "Web page".into());
        let parent = (!web.isHidden() && crate::application::browser::native_human_dialog_allowed(&tab.session_id))
            .then(|| web.window()).flatten();
        super::dialogs::present(tab, kind, message.to_string(), origin, default, parent, answer);
    }

    fn navigation(&self, web: &WKWebView, navigation: Option<&WKNavigation>, kind: &str, error: Option<String>) {
        if let Some(navigation) = navigation {
            super::macos::navigation_event(&self.ivars().tab, navigation, kind, error.clone());
        }
        self.emit(web, kind, error);
    }

    fn emit(&self, web: &WKWebView, kind: &str, error: Option<String>) {
        let tab = &self.ivars().tab;
        let Ok(state) = super::macos::tab_state(tab) else { return; };
        crate::application::browser::native_page_event(tab, state.clone(), kind == "loading" || kind == "crashed");
        let _ = tab.app.emit("embedded-browser://event", serde_json::json!({
            "sessionId": tab.session_id, "tabId": tab.tab_id,
            "kind": kind, "state": state, "error": error,
        }));
    }
}
