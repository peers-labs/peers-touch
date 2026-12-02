use super::*;
use super::capability::check_execution;
use crate::application::tools::shell_process::ExecutionControl;

pub(super) fn execute(runtime: &PluginToolRuntime, arguments: &Value, control: &ExecutionControl, cap: usize) -> Result<Value, String> {
    check_execution(control)?;
    match runtime {
        PluginToolRuntime::Static { response } => {
            if serde_json::to_vec(response).map_err(|_| "PLUGIN_RESULT_ENCODING_FAILED")?.len() > cap {
                return Err("PLUGIN_RESULT_TOO_LARGE".into());
            }
            Ok(redact_json_value(response))
        }
        PluginToolRuntime::Http { url, method, headers, timeout_ms } => {
            let url = validate_connector_url(url)?;
            validate_connector_headers(headers.as_ref())?;
            let method = Method::from_bytes(method.as_deref().unwrap_or("POST").to_ascii_uppercase().as_bytes())
                .map_err(|_| "PLUGIN_HTTP_METHOD_INVALID")?;
            if method != Method::GET && method != Method::POST { return Err("PLUGIN_HTTP_METHOD_INVALID".into()); }
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_millis(timeout_ms.unwrap_or(8000).clamp(1, 10000)))
                .build().map_err(|_| "PLUGIN_HTTP_CLIENT_FAILED")?;
            let mut request = client.request(method.clone(), url.clone());
            if let Some(headers) = headers {
                for (key, value) in headers { request = request.header(key, value); }
            }
            if method == Method::POST { request = request.json(arguments); }
            let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()
                .map_err(|_| "PLUGIN_HTTP_RUNTIME_FAILED")?;
            runtime.block_on(async {
                let exchange = async {
                    let mut response = request.send().await.map_err(|_| "PLUGIN_HTTP_REQUEST_FAILED")?;
                    let status = response.status().as_u16();
                    if !response.status().is_success() { return Err(format!("PLUGIN_HTTP_STATUS_{status}")); }
                    if response.content_length().is_some_and(|size| size > cap as u64) {
                        return Err("PLUGIN_RESULT_TOO_LARGE".into());
                    }
                    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
                        .and_then(|value| value.to_str().ok()).unwrap_or("").to_string();
                    let mut bytes = Vec::new();
                    while let Some(chunk) = response.chunk().await.map_err(|_| "PLUGIN_HTTP_READ_FAILED")? {
                        if bytes.len().saturating_add(chunk.len()) > cap { return Err("PLUGIN_RESULT_TOO_LARGE".into()); }
                        bytes.extend_from_slice(&chunk);
                    }
                    let body = std::str::from_utf8(&bytes).map_err(|_| "PLUGIN_RESULT_NOT_UTF8")?;
                    let parsed = if content_type.contains("application/json") {
                        serde_json::from_str::<Value>(body).map_err(|_| "PLUGIN_RESULT_INVALID_JSON")?
                    } else { json!({"text": body}) };
                    Ok(json!({
                        "status": status, "url": connector_url_origin(&url), "contentType": content_type,
                        "body": redact_json_value(&parsed), "redactions": ["secret-like-json-fields"]
                    }))
                };
                tokio::pin!(exchange);
                loop {
                    check_execution(control)?;
                    tokio::select! {
                        result = &mut exchange => {
                            check_execution(control)?;
                            return result;
                        }
                        _ = tokio::time::sleep(control.remaining_execution_budget()?.min(Duration::from_millis(20))) => {}
                    }
                }
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, atomic::Ordering, mpsc};

    #[test]
    fn http_plugin_refuses_oversized_original_response() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/tool", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut buffer = [0u8; 4096];
            let _ = stream.read(&mut buffer);
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\nConnection: close\r\n\r\n").unwrap();
        });
        let control = ExecutionControl::default();
        control.bind_execution_deadline(2000,0).unwrap();
        let runtime = PluginToolRuntime::Http {url, method: None, headers: None, timeout_ms: Some(2000)};
        assert_eq!(execute(&runtime,&json!({}),&control,1024).unwrap_err(),"PLUGIN_RESULT_TOO_LARGE");
        server.join().unwrap();
    }

    #[test]
    fn http_plugin_cancellation_drops_owned_exchange() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/tool", listener.local_addr().unwrap());
        let (ready_tx,ready_rx) = mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut buffer = [0u8;4096];
            let _ = stream.read(&mut buffer);
            ready_tx.send(()).unwrap();
            // A request-body packet may follow the headers. Require EOF,
            // not merely a timeout, to establish owned transport release.
            loop { if stream.read(&mut buffer).unwrap() == 0 { break; } }
        });
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(2000,0).unwrap();
        let stop=control.clone();
        let canceller=std::thread::spawn(move || {
            ready_rx.recv_timeout(Duration::from_secs(2)).unwrap();
            stop.cancelled.store(true,Ordering::Release);
        });
        let runtime=PluginToolRuntime::Http {url,method:None,headers:None,timeout_ms:Some(2000)};
        assert_eq!(execute(&runtime,&json!({}),&control,1024).unwrap_err(),"PLUGIN_EXECUTION_CANCELLED");
        canceller.join().unwrap();
        server.join().unwrap();
    }
}
