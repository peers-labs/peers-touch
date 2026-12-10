//! Same-tab diagnostics behind the original worker and control lease.
//! Page observations are untrusted; no script receives application IPC.
use serde_json::{json, Value};
use super::{BrowserError, TabMeta, evaluate_tab, refresh_location, session_handle, verify_ref};

pub(super) fn mutates(tool: &str, args: &Value) -> bool {
    match tool {
        "browser_snapshot" | "browser_screenshot" | "browser_console_messages" |
        "browser_network_requests" | "browser_locate" => false,
        "browser_tabs" | "browser_dialog" => args.get("action").and_then(Value::as_str).unwrap_or("list") != "list",
        _ => true,
    }
}

pub(super) async fn execute(session_id: &str, tab_id: &str, tool: &str, args: &Value)
    -> Result<(Value, TabMeta), BrowserError>
{
    super::require_execution_state(session_id, tab_id, mutates(tool, args),
        tool == "browser_history" && args.get("action").and_then(Value::as_str) == Some("reload"))?;
    let session = session_handle(session_id)?;
    let tab = session.tab(tab_id)?;
    if tool == "browser_history" {
        let direction = match string(args, "action")? {
            "back" => super::HistoryDirection::Back,
            "forward" => super::HistoryDirection::Forward,
            "reload" => super::HistoryDirection::Reload,
            _ => return Err(BrowserError::invalid("unknown history action")),
        };
        let meta = super::history(session.app.clone(), session_id, tab_id.into(), direction).await?;
        return Ok((json!({ "navigated": true }), meta));
    }
    if tool == "browser_tabs" {
        match args.get("action").and_then(Value::as_str).unwrap_or("list") {
            "list" => {}
            "open" => { super::open_tab(session_id, string(args, "url")?.into()).await?; }
            "close" => {
                // Keep a tab for reporting the same session's post-action truth.
                if super::list_tabs(session_id).await?.len() <= 1 {
                    return Err(BrowserError::invalid("cannot close the last tab through a model tool"));
                }
                super::close_tab(session_id, tab_id.into()).await?;
            }
            _ => return Err(BrowserError::invalid("unknown tabs action")),
        }
        let tabs = super::list_tabs(session_id).await?;
        let meta = tabs.iter().find(|meta| meta.tab_id == tab_id).or(tabs.first())
            .ok_or_else(|| BrowserError::failed("session has no remaining tab"))?.clone();
        return Ok((json!({ "tabs": tabs }), meta));
    }
    if tool == "browser_dialog" {
        let native = tab.native.as_ref().ok_or_else(|| BrowserError {
            code: "BROWSER_UNSUPPORTED_ON_BACKEND", message: "dialog bridge requires embedded WebKit".into(),
        })?;
        let value = native.dialog(args.get("action").and_then(Value::as_str).unwrap_or("list").into(),
            args.get("dialog_id").and_then(Value::as_str).map(String::from),
            args.get("text").and_then(Value::as_str).map(String::from)).await.map_err(BrowserError::failed)?;
        return Ok((value, tab.meta()));
    }
    let mut input = args.clone();
    let object = input.as_object_mut().ok_or_else(|| BrowserError::invalid("object arguments required"))?;
    if let Some(reference) = args.get("element_ref").and_then(Value::as_str) {
        let snapshot = string(args, "snapshot_ref")?;
        if !reference.starts_with(&format!("{snapshot}-")) { return Err(BrowserError::stale()); }
        object.insert("ref".into(), json!(verify_ref(&tab, reference)?));
    }
    let script = page_script(tool, &input)?;
    // Keep DOM stamps for the admitted action, but invalidate exposed refs
    // before execution. Throwing, oversized and unserializable results may
    // all follow a real mutation and must never preserve the old generation.
    let mutation = mutates(tool, args);
    let result = execute_page_script(&tab.generation, mutation, evaluate_tab(&tab, script)).await;
    if mutation {
        super::emit_meta(&session.app, &session);
        if !tab.execution_uncertain.load(std::sync::atomic::Ordering::Acquire) {
            let _ = evaluate_tab(&tab, "document.querySelectorAll('[data-pt-bref]').forEach(el => el.removeAttribute('data-pt-bref')); 'ok'".into()).await;
        }
    }
    let value = result?;
    refresh_location(&tab).await?;
    Ok((value, tab.meta()))
}

async fn execute_page_script(
    generation: &std::sync::atomic::AtomicU64, mutation: bool,
    action: impl std::future::Future<Output = Result<String, BrowserError>>,
) -> Result<Value, BrowserError> {
    if mutation { generation.fetch_add(1, std::sync::atomic::Ordering::AcqRel); }
    let raw = action.await?;
    if raw.len() > 32_768 { return Err(BrowserError::invalid("debug result exceeds 32768 bytes; select a smaller result")); }
    serde_json::from_str(&raw).map_err(|error| BrowserError::failed(format!("debug result is not JSON: {error}")))
}

fn page_script(tool: &str, input: &Value) -> Result<String, BrowserError> {
    // Diagnostic hooks start before the first evaluate on a CDP document too.
    let bridge = include_str!("../embedded_browser/page_bridge.js");
    if tool == "browser_evaluate" {
        let args = input;
        let encoded = serde_json::to_string(string(args, "script")?).map_err(|error| BrowserError::invalid(error.to_string()))?;
        Ok(format!("(async () => {{ if (!window.__ptBrowserDebug) {{ {bridge} }} const result = await (0, eval)({encoded}); return JSON.stringify({{result: result ?? null}}); }})()"))
    } else {
        let command = match tool {
            "browser_console_messages" => "console", "browser_network_requests" => "network",
            "browser_locate" => "locate", "browser_highlight" => "highlight",
            "browser_mutate" => "mutate", "browser_rollback" => "rollback", "browser_pick" => "pick",
            _ => return Err(BrowserError::invalid("unsupported debug tool")),
        };
        let mut input = input.clone();
        input.as_object_mut().ok_or_else(|| BrowserError::invalid("object arguments required"))?.insert("command".into(), json!(command));
        let encoded = serde_json::to_string(&input).map_err(|error| BrowserError::invalid(error.to_string()))?;
        Ok(format!("(() => {{ if (!window.__ptBrowserDebug) {{ {bridge} }} return JSON.stringify(window.__ptBrowserDebug.command({encoded})); }})()"))
    }
}

fn string<'a>(args: &'a Value, key: &str) -> Result<&'a str, BrowserError> {
    args.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
        .ok_or_else(|| BrowserError::invalid(format!("{key} required")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    #[test]
    fn executed_mutation_invalidates_refs_on_every_error_exit() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        for result in [
            Err(BrowserError::failed("site threw after editing")),
            Ok(format!("\"{}\"", "x".repeat(32_768))),
            Ok("unserializable".into()),
        ] {
            let generation = AtomicU64::new(7);
            let result = rt.block_on(execute_page_script(&generation, true, async {
                // The pre-edit snapshot is already stale when the page starts.
                assert!(super::super::parse_ref(generation.load(Ordering::Acquire), "g7-e1").is_err());
                result
            }));
            assert!(result.is_err());
            assert!(super::super::parse_ref(generation.load(Ordering::Acquire), "g7-e1").is_err());
        }
    }

    #[test]
    fn first_cdp_evaluation_records_its_own_console_output() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let directory = std::env::temp_dir().join(format!("pt-browser-first-debug-{}", ulid::Ulid::new()));
        std::fs::create_dir_all(&directory).unwrap();
        runtime.block_on(async {
            let mut browser = super::super::launch_browser(&directory, true).await.unwrap();
            let page = browser.new_page("about:blank").await.unwrap();
            let script = page_script("browser_evaluate", &json!({ "script": "console.error('first debug evidence'); 42" })).unwrap();
            let raw = super::super::eval_json(&page, script).await.unwrap();
            assert_eq!(serde_json::from_str::<Value>(&raw).unwrap()["result"], 42);
            let script = page_script("browser_console_messages", &json!({ "limit": 10 })).unwrap();
            let raw = super::super::eval_json(&page, script).await.unwrap();
            let messages = serde_json::from_str::<Value>(&raw).unwrap();
            assert!(messages["messages"].as_array().unwrap().iter()
                .any(|row| row["level"] == "error" && row["text"] == "first debug evidence"));
            page.close().await.unwrap();
            browser.close().await.unwrap();
        });
        std::fs::remove_dir_all(directory).unwrap();
    }

}
