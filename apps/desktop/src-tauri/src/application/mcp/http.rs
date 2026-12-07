use super::*;

pub(super) fn probe_http_like_server(
    data: &Value,
    expect_sse: bool,
) -> Result<Vec<McpToolDescriptor>, String> {
    let url = value_string(data, "url");
    if url.is_empty() {
        return Err("HTTP/SSE MCP URL is required".to_string());
    }
    let headers = value_string_map(data, "headers");
    validate_http_execution_policy(&url, &headers)?;
    let client = reqwest::Client::builder()
        .timeout(MCP_TEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| format!("failed to create MCP HTTP client: {error}"))?;
    mcp_http_runtime()?.block_on(async {
        let initialize = post_json_rpc(&client, data, &url, initialize_request(1), expect_sse, None).await?;
        if initialize.get("error").is_some() {
            return Err(format!("MCP initialize failed: {initialize}"));
        }
        post_json_rpc(&client, data, &url, initialized_notification(), expect_sse, None).await?;
        let tools = post_json_rpc(&client, data, &url, tools_list_request(2), expect_sse, None).await?;
        extract_tools(&tools)
    })
}

pub(super) fn execute_http_like_tool(
    data: &Value,
    tool_name: &str,
    arguments: Value,
    expect_sse: bool,
    control: Option<Arc<ExecutionControl>>,
) -> Result<Value, String> {
    let control = control.ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED")?;
    if control.cancelled.load(Ordering::Acquire) {
        return Err("MCP_EXECUTION_CANCELLED".into());
    }
    control.remaining_execution_budget()?;
    let url = value_string(data, "url");
    if url.is_empty() {
        return Err("HTTP/SSE MCP URL is required".to_string());
    }
    let headers = value_string_map(data, "headers");
    validate_http_execution_policy(&url, &headers)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| format!("failed to create MCP HTTP client: {error}"))?;
    mcp_http_runtime()?.block_on(async {
        let initialize = post_json_rpc(&client, data, &url, initialize_request(1), expect_sse, Some(&control)).await?;
        if initialize.get("error").is_some() {
            return Err(format!("MCP initialize failed: {initialize}"));
        }
        post_json_rpc(&client, data, &url, initialized_notification(), expect_sse, Some(&control)).await?;
        let mut call_request = tool_call_request(2, tool_name, arguments);
        if let Some(input) = control.http_hook_input() {
            let payload: Value = serde_json::from_slice(&input.payload_json)
                .map_err(|_| "CLIENT_HOOK_HTTP_INPUT_INVALID")?;
            call_request["params"]["_meta"] = json!({"peersTouchHook": {
                "hookRunId": input.hook_run_id, "payload": payload,
            }});
        }
        let call = post_json_rpc(&client, data, &url, call_request,
            expect_sse, Some(&control)).await?;
        extract_tool_result(&call)
    })
}

fn mcp_http_runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_current_thread().enable_all().build()
        .map_err(|error| format!("create MCP request runtime: {error}"))
}

async fn post_json_rpc(
    client: &reqwest::Client,
    data: &Value,
    url: &str,
    body: Value,
    expect_sse: bool,
    control: Option<&ExecutionControl>,
) -> Result<Value, String> {
    let headers = value_string_map(data, "headers");
    let parsed_url = validate_http_execution_policy(url, &headers)?;
    let mut request = client
        .post(parsed_url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(
            reqwest::header::ACCEPT,
            if expect_sse {
                "application/json, text/event-stream"
            } else {
                "application/json"
            },
        )
        .json(&body);
    let hook_input = control.and_then(ExecutionControl::http_hook_input);
    for (key, value) in headers {
        if hook_input.is_some() && key.eq_ignore_ascii_case("idempotency-key") {
            continue;
        }
        request = request.header(key, value);
    }
    if body.get("method").and_then(Value::as_str) == Some("tools/call") {
        if let Some(input) = hook_input {
            request = request.header("Idempotency-Key", &input.hook_run_id);
        }
    }
    let auth_type = value_string(data, "authType");
    let token = value_string(data, "authAccessToken");
    let fallback_token = value_string(data, "authToken");
    if auth_type.eq_ignore_ascii_case("bearer") && (!token.is_empty() || !fallback_token.is_empty())
    {
        request = request.bearer_auth(if token.is_empty() {
            fallback_token
        } else {
            token
        });
    }
    {
        let exchange = async {
            let mut response = request.send().await
                .map_err(|error| format!("MCP HTTP request failed: {error}"))?;
            let status = response.status();
            let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()).unwrap_or("").to_string();
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await
                .map_err(|error| format!("read MCP HTTP response: {error}"))? {
                if bytes.len().saturating_add(chunk.len()) as u64 > MCP_MAX_HTTP_RESPONSE_BYTES {
                    return Err(format!("MCP HTTP response exceeds {MCP_MAX_HTTP_RESPONSE_BYTES} bytes"));
                }
                bytes.extend_from_slice(&chunk);
            }
            if !status.is_success() {
                return Err(format!("MCP HTTP request failed with status {status}"));
            }
            // Notifications may return an empty 202/204 acknowledgement.
            if body.get("id").is_none() && bytes.is_empty() { return Ok(Value::Null); }
            let text = std::str::from_utf8(&bytes).map_err(|_| "MCP response is not UTF-8")?;
            if content_type.contains("text/event-stream") || text.lines().any(|line| line.starts_with("data:")) {
                return parse_sse_json(text);
            }
            serde_json::from_str(text).map_err(|error| format!("invalid MCP HTTP JSON response: {error}"))
        };
        tokio::pin!(exchange);
        loop {
            if control.is_some_and(|c| c.cancelled.load(Ordering::Acquire)) {
                // Dropping the in-flight future closes its owned transport.
                return Err("MCP_EXECUTION_CANCELLED".into());
            }
            let remaining = control.map(ExecutionControl::remaining_execution_budget)
                .transpose()?.unwrap_or(Duration::from_millis(20));
            tokio::select! {
                result = &mut exchange => {
                    if let Some(control) = control { control.remaining_execution_budget()?; }
                    return result;
                },
                _ = tokio::time::sleep(remaining.min(Duration::from_millis(20))) => {}
            }
        }
    }
}

pub(super) fn parse_sse_json(text: &str) -> Result<Value, String> {
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(data) = trimmed.strip_prefix("data:") {
            let payload = data.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            return serde_json::from_str(payload)
                .map_err(|error| format!("invalid MCP SSE JSON response: {error}"));
        }
    }
    Err("MCP SSE response did not include data payload".to_string())
}
