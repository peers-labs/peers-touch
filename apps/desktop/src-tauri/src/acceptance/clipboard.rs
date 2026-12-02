use tauri::{plugin::TauriPlugin, Manager, Runtime, Url};
use webkit2gtk::{glib::prelude::ObjectExt, PermissionRequestExt, WebViewExt};

fn is_app_origin(uri: &str, dev_url: Option<&Url>) -> bool {
    let Ok(url) = Url::parse(uri) else {
        return false;
    };
    if url.scheme() == "tauri"
        && url.host_str() == Some("localhost")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
    {
        return true;
    }
    dev_url.is_some_and(|expected| {
        matches!(expected.scheme(), "http" | "https")
            && matches!(expected.host_str(), Some("localhost" | "127.0.0.1" | "::1"))
            && url.origin() == expected.origin()
    })
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("acceptance-clipboard")
        .on_webview_ready(|webview| {
            if webview.label() != "main" {
                return;
            }
            let dev_url = if cfg!(feature = "custom-protocol") {
                None
            } else {
                webview.app_handle().config().build.dev_url.clone()
            };
            webview
                .with_webview(move |view| {
                    view.inner()
                        .connect_permission_request(move |view, request| {
                            // The current GTK binding predates this WebKit 2.42 type.
                            // Use its actual GObject type and the native permission API.
                            if request.type_().name() != "WebKitClipboardPermissionRequest" {
                                return false;
                            }
                            if view
                                .uri()
                                .is_some_and(|uri| is_app_origin(&uri, dev_url.as_ref()))
                            {
                                request.allow();
                            } else {
                                request.deny();
                            }
                            true
                        });
                })
                .expect("acceptance clipboard permission handler registration failed");
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::is_app_origin;
    use tauri::Url;

    #[test]
    fn permits_only_the_native_app_and_exact_configured_loopback_origin() {
        let dev = Url::parse("http://localhost:3210").unwrap();
        assert!(is_app_origin("tauri://localhost", None));
        assert!(is_app_origin("tauri://localhost/chat", None));
        assert!(is_app_origin("http://localhost:3210/chat", Some(&dev)));
        for uri in [
            "http://localhost:3210",
            "tauri://external",
            "tauri://localhost:4000",
            "tauri://user@localhost",
            "https://example.com",
            "data:text/html,test",
            "invalid",
        ] {
            assert!(!is_app_origin(uri, None));
        }
        for uri in [
            "http://localhost:3211",
            "http://127.0.0.1:3210",
            "https://localhost:3210",
            "http://localhost.example.com:3210",
        ] {
            assert!(!is_app_origin(uri, Some(&dev)));
        }
        let remote_dev = Url::parse("https://example.com").unwrap();
        assert!(!is_app_origin("https://example.com", Some(&remote_dev)));
    }
}
