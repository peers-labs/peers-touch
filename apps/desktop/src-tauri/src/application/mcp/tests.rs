use super::*;
use super::http::parse_sse_json;
    use std::io::{BufReader, Read, Write};
    use std::sync::mpsc;
    use std::net::TcpListener;
    use std::thread;

    fn execution_control(budget_ms: i64) -> Arc<ExecutionControl> {
        let control = Arc::new(ExecutionControl::default());
        control.bind_execution_deadline(budget_ms, 0).unwrap();
        control
    }

    #[test]
    fn normalize_accepts_all_supported_transports() {
        for transport in ["stdio", "http", "sse"] {
            let mut data = json!({
                "name": format!("server-{transport}"),
                "type": transport,
            });
            normalize_mcp_value(&mut data).expect("supported transport should normalize");
            assert_eq!(data.get("type").and_then(Value::as_str), Some(transport));
            assert!(data.get("createdAt").and_then(Value::as_str).is_some());
            assert!(data.get("updatedAt").and_then(Value::as_str).is_some());
        }
    }

    #[test]
    fn normalize_rejects_unknown_transport() {
        let mut data = json!({
            "name": "bad-server",
            "type": "websocket",
        });
        let err = normalize_mcp_value(&mut data).expect_err("unknown transport should fail");
        assert!(err.contains("stdio, http, or sse"));
    }

    #[test]
    fn mcp_store_spec_is_actor_scoped_and_encrypted() {
        let alice = mcp_store_spec("ptid:person:alice").expect("alice MCP store spec");
        let bob = mcp_store_spec("ptid:person:bob").expect("bob MCP store spec");

        assert_eq!(alice.encryption_level, EncryptionLevel::L2);
        assert_eq!(alice.domain, "agent-mcp");
        assert_ne!(alice.user_scope, bob.user_scope);
        assert_ne!(alice.key_ref, bob.key_ref);
    }

    #[test]
    fn stdio_execution_policy_rejects_shell_wrappers() {
        let err = validate_stdio_execution_policy("sh", &["-c".to_string()], &[])
            .expect_err("shell wrappers should be rejected");

        assert!(err.contains("shell"));
    }

    #[test]
    fn stdio_execution_policy_rejects_reserved_env() {
        let err = validate_stdio_execution_policy(
            "python3",
            &[],
            &[("PEERS_TOUCH_AGENT_ID".to_string(), "override".to_string())],
        )
        .expect_err("reserved env should be rejected");

        assert!(err.contains("reserved"));
    }

    #[test]
    fn http_execution_policy_allows_loopback_http() {
        let parsed =
            validate_http_execution_policy("http://127.0.0.1:3030/mcp", &[]).expect("loopback ok");

        assert_eq!(parsed.scheme(), "http");
    }

    #[test]
    fn http_execution_policy_rejects_public_http() {
        let err = validate_http_execution_policy("http://example.com/mcp", &[])
            .expect_err("public http should be rejected");

        assert!(err.contains("loopback"));
    }

    #[test]
    fn http_execution_policy_rejects_private_literal_ip() {
        let err = validate_http_execution_policy("https://192.168.1.10/mcp", &[])
            .expect_err("private literal IP should be rejected");

        assert!(err.contains("private"));
    }

    #[test]
    fn http_execution_policy_rejects_header_injection() {
        let err = validate_http_execution_policy(
            "https://example.com/mcp",
            &[("X-Test\nInjected".to_string(), "value".to_string())],
        )
        .expect_err("header control chars should be rejected");

        assert!(err.contains("control"));
    }

    #[test]
    fn mcp_tool_policy_allows_workspace_relative_paths() {
        let workspace = std::env::temp_dir().join(format!(
            "peers-touch-mcp-policy-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_else(|_| Duration::from_secs(0))
                .as_nanos()
        ));
        fs::create_dir_all(&workspace).expect("workspace should be created");
        let policy = mcp_execution_policy(
            Some(&workspace.to_string_lossy()),
            Some(&Vec::<String>::new()),
        )
        .expect("policy should build");

        validate_tool_arguments_policy(&json!({ "path": "notes/today.md" }), &policy)
            .expect("workspace-relative paths should be allowed");

        let _ = fs::remove_dir_all(workspace);
    }

    #[test]
    fn mcp_tool_policy_rejects_absolute_paths_outside_allowed_roots() {
        let workspace = std::env::temp_dir().join(format!(
            "peers-touch-mcp-policy-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_else(|_| Duration::from_secs(0))
                .as_nanos()
        ));
        fs::create_dir_all(&workspace).expect("workspace should be created");
        let policy = mcp_execution_policy(
            Some(&workspace.to_string_lossy()),
            Some(&Vec::<String>::new()),
        )
        .expect("policy should build");

        let err = validate_tool_arguments_policy(&json!({ "path": "/etc/hosts" }), &policy)
            .expect_err("absolute path outside roots should be rejected");
        assert!(err.contains("outside allowed roots"));

        let _ = fs::remove_dir_all(workspace);
    }

    #[test]
    fn parse_sse_json_reads_first_data_payload() {
        let parsed = parse_sse_json(
            "event: message\n\
             data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"read_file\"}]}}\n\n",
        )
        .expect("SSE payload should parse");
        assert_eq!(parsed.get("id").and_then(Value::as_i64), Some(2));
    }

    #[test]
    fn normalizes_mcp_bytes_into_original_source_bound_resources() {
        use base64::Engine;
        use crate::application::desktop_executor_worker::resource_registry::{ResourceRegistry, RegistryOutputCapture};
        use crate::model::agent::{ToolArtifactSource, ToolArtifactRole};
        let root = std::env::temp_dir().join(format!("pt-mcp-content-{}", ulid::Ulid::new()));
        let registry = ResourceRegistry::open_test(&root.join("registry.sqlite"), "ptid:test:content", "device").unwrap();
        let source = ToolArtifactSource {
            conversation_id:"topic".into(), turn_id:"turn".into(), attempt_id:"attempt".into(),
            tool_call_id:"call".into(), device_id:"device".into(), capability_session_id:"session".into(),
            request_id:"request".into(), fencing_token:7, role:ToolArtifactRole::Output as i32,
        };
        let control = ExecutionControl::default();
        control.retain_output(Arc::new(RegistryOutputCapture::new(registry.clone(), source.clone()))).unwrap();
        let binary = vec![0_u8, 255, 128, 7];
        let text = "原始文本\n".repeat(4000);
        let output = normalize_tool_contents(json!({"content":[
            {"type":"text","text":"summary"},
            {"type":"resource","resource":{"uri":"file:///never-read","mimeType":"text/plain","text":text}},
            {"type":"resource","resource":{"uri":"untrusted.bin","mimeType":"application/octet-stream",
                "blob":base64::engine::general_purpose::STANDARD.encode(&binary)}},
            {"type":"resource_link","name":"remote","uri":"file:///never-fetch"}
        ],"artifacts":[{"client_local_ref":"forged"}]}), &control).unwrap();
        assert_eq!(output["contents"]["items"][0]["text"], "summary");
        assert!(output.get("content").is_none());
        assert_eq!(output["artifacts"].as_array().unwrap().len(), 2);
        for (index, expected) in [text.as_bytes(), binary.as_slice()].into_iter().enumerate() {
            let reference = output["contents"]["items"][index+1]["resource"]["artifact_id"].as_str().unwrap();
            let artifact = registry.resolve_artifact(reference).unwrap();
            assert_eq!(registry.read_tool_artifact(&artifact).unwrap(), expected);
            let mut expected_source = source.clone();
            expected_source.role = ToolArtifactRole::McpResource as i32;
            assert_eq!(artifact.tool_source.as_ref(), Some(&expected_source));
            assert_eq!(output["artifacts"][index]["client_local_ref"], reference);
        }
        let failed = normalize_tool_contents(json!({"content":[
            {"type":"resource","resource":{"mimeType":"text/plain","text":"retained before malformed item"}},
            {"type":"image","data":"!invalid","mimeType":"image/png"}
        ]}), &control);
        assert_eq!(failed.unwrap_err(), "MCP_MEDIA_BASE64_INVALID");
        assert_eq!(registry.retained_tool_artifacts(&source).unwrap().len(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn normalizes_actual_image_bytes_without_browser_metadata_or_wire_base64() {
        use base64::Engine;
        use crate::application::desktop_executor_worker::resource_registry::{ResourceRegistry, RegistryOutputCapture};
        use crate::model::agent::{ToolArtifactSource, ToolArtifactRole};
        let root = std::env::temp_dir().join(format!("pt-mcp-media-{}", ulid::Ulid::new()));
        let registry = ResourceRegistry::open_test(&root.join("registry.sqlite"), "ptid:test:media", "device").unwrap();
        let source = ToolArtifactSource {
            conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(),
            tool_call_id: "call".into(), device_id: "device".into(), capability_session_id: "session".into(),
            request_id: "request".into(), fencing_token: 7, role: ToolArtifactRole::McpResource as i32,
        };
        let control = ExecutionControl::default();
        control.retain_output(Arc::new(RegistryOutputCapture::new(registry.clone(), source.clone()))).unwrap();
        let mut encoded = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2).write_to(&mut encoded, image::ImageFormat::Jpeg).unwrap();
        let bytes = encoded.into_inner();
        let output = normalize_tool_contents(json!({"content":[
            {"type":"image","data":base64::engine::general_purpose::STANDARD.encode(&bytes),"mimeType":"image/jpeg"}
        ]}), &control).unwrap();
        assert!(output.get("content").is_none());
        let reference = output["contents"]["items"][0]["resource"]["artifact_id"].as_str().unwrap();
        let artifact = registry.resolve_artifact(reference).unwrap();
        assert_eq!(registry.read_tool_artifact(&artifact).unwrap(), bytes);
        assert_eq!(artifact.tool_source, Some(source));
        assert!(artifact.browser_source.is_none());
        assert_eq!(output["contents"]["items"][0]["resource"]["sha256"], artifact.sha256);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn normalizes_named_text_resources_with_exact_bytes_and_mime_essence() {
        use crate::application::desktop_executor_worker::resource_registry::{ResourceRegistry, RegistryOutputCapture};
        use crate::model::agent::{ToolArtifactSource, ToolArtifactRole};
        let root = std::env::temp_dir().join(format!("pt-mcp-text-mimes-{}", ulid::Ulid::new()));
        let registry = ResourceRegistry::open_test(&root.join("registry.sqlite"), "ptid:test:text-mimes", "device").unwrap();
        let source = ToolArtifactSource {
            conversation_id: "topic".into(), turn_id: "turn".into(), attempt_id: "attempt".into(),
            tool_call_id: "call".into(), device_id: "device".into(), capability_session_id: "session".into(),
            request_id: "request".into(), fencing_token: 7, role: ToolArtifactRole::McpResource as i32,
        };
        let control = ExecutionControl::default();
        control.retain_output(Arc::new(RegistryOutputCapture::new(registry.clone(), source.clone()))).unwrap();
        for (mime, essence, extension) in [
            ("Text/CSV; charset=utf-8", "text/csv", "csv"),
            ("text/tab-separated-values", "text/tab-separated-values", "tsv"),
            ("application/x-ndjson", "application/x-ndjson", "ndjson"),
            ("application/yaml", "application/yaml", "yaml"),
            ("application/toml", "application/toml", "toml"),
            ("application/xml", "application/xml", "xml"),
        ] {
            let text = "原始内容\r\n";
            let output = normalize_tool_contents(json!({"content":[
                {"type":"resource","resource":{"mimeType":mime,"text":text,"uri":"file:///never-open"}}
            ]}), &control).unwrap();
            let reference = output["contents"]["items"][0]["resource"]["artifact_id"].as_str().unwrap();
            let artifact = registry.resolve_artifact(reference).unwrap();
            assert_eq!(artifact.mime_type, essence);
            assert!(artifact.name.ends_with(&format!(".{extension}")));
            assert_eq!(registry.read_tool_artifact(&artifact).unwrap(), text.as_bytes());
            assert_eq!(artifact.tool_source.as_ref(), Some(&source));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn stdio_stop_reaps_descendants_and_joins_blocked_reader() {
        let marker = std::env::temp_dir().join(format!("pt-mcp-stop-{}", ulid::Ulid::new()));
        let script_path = marker.with_extension("py");
        let script = format!(
            "import os,sys,time\np=os.fork()\nif p==0:\n time.sleep(30)\nelse:\n open(sys.argv[1],'w').write(str(p))\n time.sleep(30)\n"
        );
        let control = execution_control(5000);
        let running = control.clone();
        let marker_arg = marker.to_string_lossy().to_string();
        fs::write(&script_path, script).unwrap();
        let script_arg = script_path.to_string_lossy().to_string();
        let handle = thread::spawn(move || execute_tool_on_server(
            &json!({"type":"stdio","command":"python3","args":[script_arg,marker_arg]}),
            "blocked", json!({}), &McpToolExecutionPolicy::default(), Some(running)));
        let started = std::time::Instant::now();
        while !marker.exists() {
            assert!(started.elapsed() < Duration::from_secs(3));
            thread::sleep(Duration::from_millis(10));
        }
        control.cancelled.store(true, Ordering::Release);
        assert_eq!(handle.join().unwrap().unwrap_err(), "MCP_EXECUTION_CANCELLED");
        assert!(started.elapsed() < Duration::from_secs(3));
        let pid = fs::read_to_string(&marker).unwrap();
        let state = fs::read_to_string(format!("/proc/{}/stat", pid.trim()));
        if let Ok(state) = state {
            // Linux may retain an orphan zombie until init reaps it; it owns no pipe.
            assert_eq!(state.split(") ").nth(1).unwrap().chars().next(), Some('Z'));
        }
        fs::remove_file(marker).unwrap();
        fs::remove_file(script_path).unwrap();
    }

    #[test]
    fn http_stop_drops_request_before_response_headers() {
        blocked_http_exchange(true);
    }

    #[test]
    fn http_deadline_drops_request_before_response_headers() {
        blocked_http_exchange(false);
    }

    #[test]
    fn http_hook_input_preserves_original_event_and_effect_idempotency() {
        use std::io::BufRead;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let input = crate::model::agent::AgentHookToolInput {
            hook_run_id: "hook_run_original".into(), action_kind: "http".into(),
            payload_json: br#"{"event":"PreToolUse","eventId":"original","nativeValue":9007199254740993}"#.to_vec(),
        };
        let inputs = [input.clone(), crate::model::agent::AgentHookToolInput {
            hook_run_id: "hook_run_next".into(), ..input.clone()
        }];
        let expected = inputs.clone();
        let server = thread::spawn(move || {
            for exchange in 0..6 {
                let expected = &expected[exchange / 3];
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut line = String::new();
                let mut length = 0;
                let mut keys = Vec::new();
                loop {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" { break; }
                    let lower = line.to_ascii_lowercase();
                    if let Some(value) = lower.strip_prefix("content-length:") {
                        length = value.trim().parse::<usize>().unwrap();
                    }
                    if lower.starts_with("idempotency-key:") {
                        keys.push(line.split_once(':').unwrap().1.trim().to_string());
                    }
                }
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                drop(reader);
                let request: Value = serde_json::from_slice(&bytes).unwrap();
                if request["method"] == "tools/call" {
                    assert_eq!(keys, vec![expected.hook_run_id.clone()]);
                    assert_eq!(request["params"]["arguments"], json!({"target":"original"}));
                    assert_eq!(request["params"]["_meta"]["peersTouchHook"]["hookRunId"], expected.hook_run_id);
                    assert_eq!(request["params"]["_meta"]["peersTouchHook"]["payload"],
                        serde_json::from_slice::<Value>(&expected.payload_json).unwrap());
                } else {
                    assert!(keys.is_empty(), "initialization cannot borrow effect idempotency");
                }
                write_http_response(&mut stream, false, &json!({
                    "jsonrpc":"2.0","id":request["id"],"result":{"content":[{"type":"text","text":"{\"decision\":\"allow\"}"}]}
                }));
            }
        });
        for input in inputs {
            let control = execution_control(5000);
            control.bind_http_hook_input(input.clone()).unwrap();
            assert!(control.bind_http_hook_input(input).is_err());
            let output = execute_tool_on_server(&json!({
                "type":"http","url":url,
                "headers":{"Idempotency-Key":"configured-key","iDeMpOtEnCy-KeY":"duplicate-key"}
            }), "observe", json!({"target":"original"}),
                &McpToolExecutionPolicy::default(), Some(control)).unwrap();
            assert_eq!(output["content"][0]["text"], "{\"decision\":\"allow\"}");
        }
        server.join().unwrap();
    }

    fn blocked_http_exchange(cancel: bool) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let (ready_tx, ready_rx) = mpsc::channel();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut bytes = [0; 4096];
            stream.read(&mut bytes).unwrap();
            ready_tx.send(()).unwrap();
            loop {
                match stream.read(&mut bytes) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => break,
                    Err(error) => panic!("owned transport did not close: {error}"),
                }
            }
        });
        let control = execution_control(if cancel { 5000 } else { 150 });
        let running = control.clone();
        let client = thread::spawn(move || execute_tool_on_server(
            &json!({"type":"http","url":url}), "blocked", json!({}),
            &McpToolExecutionPolicy::default(), Some(running)));
        ready_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        if cancel { control.cancelled.store(true, Ordering::Release); }
        assert_eq!(client.join().unwrap().unwrap_err(), if cancel {
            "MCP_EXECUTION_CANCELLED"
        } else {
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"
        });
        server.join().unwrap();
    }

    #[test]
    fn extract_tools_preserves_tool_contracts() {
        let response = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "result": {
                "tools": [
                    {
                        "name": "read_file",
                        "description": "Read file",
                        "inputSchema": {"type": "object", "required": ["path"]}
                    },
                    { "name": "write_file", "description": "Write file" }
                ]
            }
        });
        let tools = extract_tools(&response).expect("tools/list response should parse");
        assert_eq!(tools[0].tool_name, "read_file");
        assert_eq!(tools[0].description, "Read file");
        assert!(tools[0].input_schema_json.contains("\"path\""));
        assert_eq!(tools[1].tool_name, "write_file");
    }

    #[test]
    fn test_probe_server_discovers_stdio_mcp_tools_bits_ut() {
        let script_path = write_stdio_mcp_fixture("stdio");
        let server = json!({
            "type": "stdio",
            "command": "python3",
            "args": [script_path.to_string_lossy().to_string()]
        });

        let tools = probe_server(&server).expect("stdio MCP fixture should expose tools");

        assert_eq!(tools[0].tool_name, "stdio_fixture_tool");
    }

    #[test]
    fn test_probe_server_discovers_http_mcp_tools_bits_ut() {
        let url = start_http_mcp_fixture(false, "http_fixture_tool");
        let server = json!({
            "type": "http",
            "url": url,
        });

        let tools = probe_server(&server).expect("HTTP MCP fixture should expose tools");

        assert_eq!(tools[0].tool_name, "http_fixture_tool");
    }

    #[test]
    fn test_probe_server_discovers_sse_mcp_tools_bits_ut() {
        let url = start_http_mcp_fixture(true, "sse_fixture_tool");
        let server = json!({
            "type": "sse",
            "url": url,
        });

        let tools = probe_server(&server).expect("SSE MCP fixture should expose tools");

        assert_eq!(tools[0].tool_name, "sse_fixture_tool");
    }

    #[test]
    fn test_execute_stdio_mcp_tool_closes_loop_bits_ut() {
        let script_path = write_stdio_mcp_fixture("stdio-execute");
        let output = execute_tool_on_server(
            &json!({
                "type": "stdio",
                "command": "python3",
                "args": [script_path.to_string_lossy().to_string()]
            }),
            "stdio_fixture_tool",
            json!({ "query": "alpha" }),
            &McpToolExecutionPolicy::default(),
            Some(execution_control(5000)),
        )
        .expect("stdio MCP fixture tool should execute");

        assert_eq!(
            output
                .get("content")
                .and_then(Value::as_array)
                .and_then(|items| {
                    items
                        .first()
                        .and_then(|item| item.get("text"))
                        .and_then(Value::as_str)
                }),
            Some("stdio_fixture_tool:alpha")
        );
    }

    #[test]
    fn client_mcp_capability_uses_station_assigned_tool_identity() {
        use crate::application::desktop_executor_worker::resource_registry::{ResourceRegistry, RegistryOutputCapture};
        use crate::model::agent::{ToolArtifactSource, ToolArtifactRole};
        let _guard = storage::test_storage_env_lock();
        let actor_ptid = format!("ptid:person:mcp-dynamic-{}", ulid::Ulid::new());
        let script_path = write_stdio_mcp_fixture("stdio-capability");
        let capability_id = format!("mcp.tool.{}", "a".repeat(64));
        let data = json!({
            "serverId": "server-client-runtime",
            "name": "client-runtime",
            "type": "stdio",
            "executionOwner": "client",
            "command": "python3",
            "args": [script_path.to_string_lossy().to_string()],
            "enabled": true,
            "tools": [{
                "name": "stdio_fixture_tool",
                "providerToolName": "mcp_fixture_stdio",
                "capabilityId": capability_id,
                "capabilityVersion": "3"
            }]
        });
        station_projection::upsert_client_executor_projection(&actor_ptid, data)
            .expect("persist client MCP executor projection");

        let contracts =
            mcp_client_capability_contracts(&actor_ptid).expect("load MCP capability contracts");
        assert_eq!(contracts, vec![(capability_id.clone(), "3".to_string())]);

        let root = std::env::temp_dir().join(format!("pt-mcp-capability-{}", ulid::Ulid::new()));
        let registry = ResourceRegistry::open_test(&root.join("registry.sqlite"), &actor_ptid, "device").unwrap();
        let control = execution_control(5000);
        control.retain_output(Arc::new(RegistryOutputCapture::new(registry, ToolArtifactSource {
            conversation_id:"topic".into(), turn_id:"turn".into(), attempt_id:"attempt".into(),
            tool_call_id:"tool-call-client-mcp".into(), device_id:"device".into(), capability_session_id:"session".into(),
            request_id:"request".into(), fencing_token:7, role:ToolArtifactRole::Output as i32,
        }))).unwrap();
        let result = mcp_execute_capability(
            &actor_ptid,
            &capability_id,
            json!({"query": "desktop-local"}),
            Some("tool-call-client-mcp".to_string()),
            None,
            Some(Vec::new()),
            control,
        );
        assert!(
            result.ok,
            "dynamic MCP capability failed: {:?}",
            result.error
        );
        let payload = result.data.expect("dynamic MCP result payload");
        let value: Value =
            serde_json::from_str(&payload.status).expect("decode dynamic MCP result");
        assert_eq!(
            value
                .get("output")
                .and_then(|output| output.pointer("/contents/items"))
                .and_then(Value::as_array)
                .and_then(|items| items.first())
                .and_then(|item| item.get("text"))
                .and_then(Value::as_str),
            Some("stdio_fixture_tool:desktop-local")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn test_execute_http_mcp_tool_closes_loop_bits_ut() {
        let url = start_http_mcp_fixture(false, "http_fixture_tool");
        let output = execute_tool_on_server(
            &json!({
                "type": "http",
                "url": url,
            }),
            "http_fixture_tool",
            json!({ "query": "beta" }),
            &McpToolExecutionPolicy::default(),
            Some(execution_control(5000)),
        )
        .expect("HTTP MCP fixture tool should execute");

        assert_eq!(
            output
                .get("content")
                .and_then(Value::as_array)
                .and_then(|items| {
                    items
                        .first()
                        .and_then(|item| item.get("text"))
                        .and_then(Value::as_str)
                }),
            Some("http_fixture_tool:beta")
        );
    }

    #[test]
    fn test_execute_sse_mcp_tool_closes_loop_bits_ut() {
        let url = start_http_mcp_fixture(true, "sse_fixture_tool");
        let output = execute_tool_on_server(
            &json!({
                "type": "sse",
                "url": url,
            }),
            "sse_fixture_tool",
            json!({ "query": "gamma" }),
            &McpToolExecutionPolicy::default(),
            Some(execution_control(5000)),
        )
        .expect("SSE MCP fixture tool should execute");

        assert_eq!(
            output
                .get("content")
                .and_then(Value::as_array)
                .and_then(|items| {
                    items
                        .first()
                        .and_then(|item| item.get("text"))
                        .and_then(Value::as_str)
                }),
            Some("sse_fixture_tool:gamma")
        );
    }

    #[test]
    fn governed_http_and_sse_calls_can_outlive_probe_timeout() {
        for use_sse in [false, true] {
            let (url, server) = start_delayed_http_mcp_fixture(use_sse, [0, 0, 8200]);
            let output = execute_tool_on_server(
                &json!({"type": if use_sse { "sse" } else { "http" }, "url":url}),
                "delayed", json!({}), &McpToolExecutionPolicy::default(),
                Some(execution_control(12_000)),
            ).unwrap();
            assert_eq!(output["content"][0]["text"], "exact delayed result");
            assert_eq!(server.join().unwrap(),
                vec!["initialize", "notifications/initialized", "tools/call"]);
        }
    }

    #[test]
    fn http_and_sse_initialization_notification_and_call_share_one_budget() {
        for use_sse in [false, true] {
            let (url, server) = start_delayed_http_mcp_fixture(use_sse, [100, 100, 200]);
            let started = std::time::Instant::now();
            let result = execute_tool_on_server(
                &json!({"type": if use_sse { "sse" } else { "http" }, "url":url}),
                "delayed", json!({}), &McpToolExecutionPolicy::default(),
                Some(execution_control(300)),
            );
            assert_eq!(result.unwrap_err(), "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
            assert!(started.elapsed() < Duration::from_millis(390));
            assert_eq!(server.join().unwrap(),
                vec!["initialize", "notifications/initialized", "tools/call"]);
        }
    }

    #[test]
    fn missing_or_expired_budget_prevents_any_transport_effect() {
        for transport in ["stdio", "http", "sse"] {
            for control in [None, Some(execution_control(0))] {
                let result = execute_tool_on_server(
                    &json!({"type":transport, "url":"http://127.0.0.1:1", "command":"never-spawn"}),
                    "never-call", json!({}), &McpToolExecutionPolicy::default(), control,
                ).unwrap_err();
                assert!(result == "CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED"
                    || result == "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED", "{result}");
            }
        }
    }

    fn start_delayed_http_mcp_fixture(
        use_sse: bool, delays_ms: [u64; 3],
    ) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let mut methods = Vec::new();
            for delay in delays_ms {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                let request: Value = serde_json::from_str(&read_http_request_body(&mut stream).unwrap()).unwrap();
                methods.push(request["method"].as_str().unwrap().to_string());
                thread::sleep(Duration::from_millis(delay));
                let response = json!({"jsonrpc":"2.0", "id":request["id"],
                    "result":{"content":[{"type":"text","text":"exact delayed result"}]}});
                let text = if use_sse { format!("data: {response}\n\n") } else { response.to_string() };
                let frame = format!("HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                    if use_sse { "text/event-stream" } else { "application/json" }, text.len());
                // Deadline tests deliberately close the third exchange.
                let _ = stream.write_all(frame.as_bytes());
            }
            methods
        });
        (url, server)
    }

    fn write_stdio_mcp_fixture(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "peers-touch-mcp-{name}-{}.py",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_else(|_| Duration::from_secs(0))
                .as_nanos()
        ));
        let script = r#"
import json
import sys

def read_frame():
    line = sys.stdin.buffer.readline()
    if not line:
        return None
    return json.loads(line.decode("utf-8"))

def write_frame(message):
    body = json.dumps(message, separators=(",", ":")).encode("utf-8") + b"\n"
    sys.stdout.buffer.write(body)
    sys.stdout.buffer.flush()

while True:
    request = read_frame()
    if request is None:
        break
    method = request.get("method")
    if method == "initialize":
        write_frame({
            "jsonrpc": "2.0",
            "id": request.get("id"),
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "stdio-fixture", "version": "1.0.0"}
            }
        })
    elif method == "tools/list":
        write_frame({
            "jsonrpc": "2.0",
            "id": request.get("id"),
            "result": {
                "tools": [{"name": "stdio_fixture_tool", "description": "stdio fixture tool"}]
            }
        })
    elif method == "tools/call":
        params = request.get("params", {})
        arguments = params.get("arguments", {})
        query = arguments.get("query", "")
        write_frame({
            "jsonrpc": "2.0",
            "id": request.get("id"),
            "result": {
                "content": [
                    {"type": "text", "text": f"{params.get('name', 'stdio_fixture_tool')}:{query}"}
                ],
                "isError": False
            }
        })
"#;
        fs::write(&path, script).expect("stdio MCP fixture should be written");
        path
    }

    fn start_http_mcp_fixture(use_sse: bool, tool_name: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("MCP HTTP fixture should bind");
        let address = listener
            .local_addr()
            .expect("MCP HTTP fixture should expose address");
        thread::spawn(move || {
            for _ in 0..6 {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                let request = read_http_request_body(&mut stream)
                    .and_then(|body| serde_json::from_str::<Value>(&body).ok())
                    .unwrap_or_else(|| json!({}));
                let method = request
                    .get("method")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let response = match method.as_str() {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": 1,
                        "result": {
                            "protocolVersion": "2024-11-05",
                            "capabilities": {"tools": {}},
                            "serverInfo": {"name": "http-fixture", "version": "1.0.0"}
                        }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": 2,
                        "result": {
                            "tools": [{ "name": tool_name, "description": "fixture tool" }]
                        }
                    }),
                    "tools/call" => {
                        let arguments = request
                            .get("params")
                            .and_then(|params| params.get("arguments"))
                            .cloned()
                            .unwrap_or_else(|| json!({}));
                        let query = arguments.get("query").and_then(Value::as_str).unwrap_or("");
                        json!({
                            "jsonrpc": "2.0",
                            "id": 2,
                            "result": {
                                "content": [
                                    { "type": "text", "text": format!("{tool_name}:{query}") }
                                ],
                                "isError": false
                            }
                        })
                    }
                    _ => json!({
                        "jsonrpc": "2.0",
                        "result": {}
                    }),
                };
                write_http_response(&mut stream, use_sse, &response);
            }
        });
        format!("http://{address}/mcp")
    }

    fn read_http_request_body(stream: &mut impl Read) -> Option<String> {
        let mut buffer = Vec::new();
        let mut byte = [0_u8; 1];
        while stream.read(&mut byte).ok()? == 1 {
            buffer.push(byte[0]);
            if buffer.ends_with(b"\r\n\r\n") {
                break;
            }
        }
        let headers = String::from_utf8_lossy(&buffer);
        let content_length = headers
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length:")
                    .and_then(|value| value.trim().parse::<usize>().ok())
            })
            .unwrap_or(0);
        let mut body = vec![0_u8; content_length];
        stream.read_exact(&mut body).ok()?;
        String::from_utf8(body).ok()
    }

    fn write_http_response(stream: &mut impl Write, use_sse: bool, response: &Value) {
        let json = serde_json::to_string(response).expect("MCP response should serialize");
        let (content_type, body) = if use_sse {
            (
                "text/event-stream",
                format!("event: message\ndata: {json}\n\n"),
            )
        } else {
            ("application/json", json)
        };
        let raw = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.as_bytes().len()
        );
        stream
            .write_all(raw.as_bytes())
            .expect("MCP HTTP fixture should respond");
    }
