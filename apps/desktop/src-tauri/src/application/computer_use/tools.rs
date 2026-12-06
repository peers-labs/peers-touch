use crate::application::tools::{result_failure, shell_process::ExecutionControl, ToolError};
use crate::model::agent::{ClientCapabilityRequest, ToolArtifactRole};
use base64::Engine;
use cua_driver_sdk::ToolResult;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Clone)]
pub(super) struct NativeWindow {
    pub pid: u32,
    pub window_id: u64,
    pub app_name: String,
    pub title: String,
}

#[derive(Default)]
pub(super) struct WindowReferences(HashMap<String, NativeWindow>);

pub(super) fn prepare(
    name: &str,
    arguments: &Value,
    windows: &WindowReferences,
    session: &str,
) -> Result<(&'static str, Value, Option<NativeWindow>), String> {
    let (native, keys, needs_window): (&str, &[&str], bool) = match name {
        "computer_list_apps" => ("list_apps", &[], false),
        "computer_list_windows" => ("list_windows", &[], false),
        "computer_observe" => ("get_window_state", &["window_ref"], true),
        "computer_click" => (
            "click",
            &[
                "window_ref",
                "element_token",
                "x",
                "y",
                "capture_id",
                "button",
                "count",
                "delivery_mode",
            ],
            true,
        ),
        "computer_type_text" => ("type_text", &["window_ref", "text", "delivery_mode"], true),
        "computer_press_key" => (
            "press_key",
            &["window_ref", "key", "modifiers", "delivery_mode"],
            true,
        ),
        "computer_hotkey" => ("hotkey", &["window_ref", "keys", "delivery_mode"], true),
        "computer_scroll" => (
            "scroll",
            &[
                "window_ref",
                "x",
                "y",
                "direction",
                "amount",
                "delivery_mode",
            ],
            true,
        ),
        "computer_drag" => (
            "drag",
            &[
                "window_ref",
                "from_x",
                "from_y",
                "to_x",
                "to_y",
                "duration_ms",
            ],
            true,
        ),
        _ => return Err("COMPUTER_TOOL_UNSUPPORTED".into()),
    };
    let mut arguments = arguments
        .as_object()
        .cloned()
        .ok_or("COMPUTER_ARGUMENTS_REQUIRED")?;
    if arguments.keys().any(|key| !keys.contains(&key.as_str())) {
        return Err("COMPUTER_ARGUMENT_UNSUPPORTED".into());
    }
    if arguments
        .get("delivery_mode")
        .is_some_and(|mode| !matches!(mode.as_str(), Some("background" | "foreground")))
    {
        return Err("COMPUTER_DELIVERY_MODE_INVALID".into());
    }
    let window = if needs_window {
        let reference = arguments
            .remove("window_ref")
            .and_then(|value| value.as_str().map(str::to_owned))
            .ok_or("COMPUTER_WINDOW_REFERENCE_REQUIRED")?;
        Some(
            windows
                .0
                .get(&reference)
                .cloned()
                .ok_or("COMPUTER_WINDOW_REFERENCE_STALE: list this task's windows again")?,
        )
    } else {
        None
    };
    if let Some(window) = window.as_ref() {
        if native == "get_window_state" {
            arguments.insert("pid".into(), json!(window.pid));
            arguments.insert("window_id".into(), json!(window.window_id));
            arguments.insert("include_screenshot".into(), json!(true));
            arguments.insert("include_accessibility_tree".into(), json!(true));
            arguments.insert("tree_format".into(), json!("markdown"));
            arguments.insert("max_elements".into(), json!(200));
            arguments.insert("max_depth".into(), json!(12));
            arguments.insert("max_dimension".into(), json!(1600));
            arguments.insert("timeout_ms".into(), json!(1000));
        } else {
            arguments.insert(
                "target".into(),
                json!({"kind":"window","pid":window.pid,"window_id":window.window_id}),
            );
            if matches!(
                native,
                "click" | "scroll" | "type_text" | "press_key" | "hotkey"
            ) {
                arguments
                    .entry("delivery_mode")
                    .or_insert(json!("background"));
            }
        }
        arguments.insert("session".into(), json!(session));
    }
    Ok((native, Value::Object(arguments), window))
}

pub(super) fn normalize(
    request: &ClientCapabilityRequest,
    native: &str,
    result: ToolResult,
    windows: &mut WindowReferences,
    control: &ExecutionControl,
) -> Result<Value, String> {
    let mut observation = result
        .structured_json
        .as_deref()
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|_| "COMPUTER_OBSERVATION_INVALID")?
        .unwrap_or(Value::Null);
    if native == "list_windows" && !result.is_error {
        let rows = observation
            .get_mut("windows")
            .and_then(Value::as_array_mut)
            .ok_or("COMPUTER_WINDOW_LIST_INVALID")?;
        let mut current = HashMap::new();
        for row in rows {
            let Some(pid) = row["pid"]
                .as_u64()
                .and_then(|pid| u32::try_from(pid).ok())
                .filter(|pid| *pid > 0)
            else {
                continue;
            };
            let Some(window_id) = unsigned_integer(&row["window_id"]).filter(|id| *id > 0) else {
                continue;
            };
            let reference = windows
                .0
                .iter()
                .find(|(_, window)| window.pid == pid && window.window_id == window_id)
                .map(|(reference, _)| reference.clone())
                .unwrap_or_else(|| format!("window_{}", ulid::Ulid::new()));
            current.insert(
                reference.clone(),
                NativeWindow {
                    pid,
                    window_id,
                    app_name: row["app_name"].as_str().unwrap_or_default().into(),
                    title: row["title"].as_str().unwrap_or_default().into(),
                },
            );
            if let Some(row) = row.as_object_mut() {
                row.remove("pid");
                row.remove("window_id");
                row.insert("window_ref".into(), json!(reference));
            }
        }
        windows.0 = current;
    }
    // Pixels travel only through original artifact bytes, not a second base64
    // copy embedded in the bounded observation JSON.
    if let Some(object) = observation.as_object_mut() {
        object.remove("pid");
        object.remove("window_id");
        for field in ["screenshot", "screenshot_image", "image"] {
            if let Some(image) = object.get_mut(field).and_then(Value::as_object_mut) {
                image.remove("data");
                image.remove("data_base64");
            }
        }
    }
    let mut contents = Vec::new();
    let mut artifacts = Vec::new();
    if !result.text.is_empty() {
        contents.push(json!({"text":result.text.chars().take(8_192).collect::<String>()}));
        if result.text.chars().count() > 8_192 {
            let artifact = control.retain_resource(
                "computer-observation.txt",
                "text/plain",
                ToolArtifactRole::Output,
                result.text.as_bytes(),
            )?;
            contents.push(resource_content(&artifact)?);
            artifacts.push(artifact);
        }
    }
    if result.images.len() > 4 {
        return Err("COMPUTER_IMAGE_COUNT_EXCEEDED".into());
    }
    for (index, image) in result.images.iter().enumerate() {
        let extension = match image.mime_type.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            _ => return Err("COMPUTER_IMAGE_MIME_UNSUPPORTED".into()),
        };
        if image.data_base64.len() > 32 * 1024 * 1024 {
            return Err("COMPUTER_IMAGE_SIZE_EXCEEDED".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&image.data_base64)
            .map_err(|_| "COMPUTER_IMAGE_BASE64_INVALID")?;
        let artifact = control.retain_resource(
            &format!("computer-screen-{}.{extension}", index + 1),
            &image.mime_type,
            ToolArtifactRole::Output,
            &bytes,
        )?;
        contents.push(resource_content(&artifact)?);
        artifacts.push(artifact);
    }
    let mut output = if result.is_error {
        result_failure::builtin_failure_result(
            &request.tool_name,
            &request.tool_call_id,
            &ToolError::execution_failed(if result.text.is_empty() {
                result
                    .error_code
                    .clone()
                    .unwrap_or_else(|| "Cua refused this action".into())
            } else {
                result.text.clone()
            }),
        )
    } else {
        json!({"ok":true,"toolName":request.tool_name,"callId":request.tool_call_id})
    };
    output["output"] = json!({
        "observation":observation,
        "degraded":result.degraded,
        "driver_error_code":result.error_code,
        "contents":{"items":contents},
    });
    output["artifacts"] = json!(artifacts);
    Ok(output)
}

fn resource_content(artifact: &Value) -> Result<Value, String> {
    let size = artifact
        .get("size")
        .and_then(unsigned_integer)
        .ok_or("COMPUTER_ARTIFACT_SIZE_INVALID")?;
    for field in ["client_local_ref", "name", "mime_type", "sha256"] {
        if artifact
            .get(field)
            .and_then(Value::as_str)
            .is_none_or(str::is_empty)
        {
            return Err(format!("COMPUTER_ARTIFACT_METADATA_INVALID: {field}"));
        }
    }
    Ok(json!({"resource":{
        "artifact_id":artifact["client_local_ref"],"name":artifact["name"],
        "mime_type":artifact["mime_type"],"size":size.to_string(),
        "sha256":artifact["sha256"],
    }}))
}

fn unsigned_integer(value: &Value) -> Option<u64> {
    match value {
        Value::Number(value) => value.as_u64(),
        Value::String(value) => value.parse().ok(),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_media_contents_remain_inside_original_tool_output() {
        use crate::application::desktop_executor_worker::resource_registry::{
            RegistryOutputCapture, ResourceRegistry,
        };
        use crate::model::agent::ToolArtifactSource;
        use cua_driver_sdk::ImageContent;
        use std::sync::Arc;

        let root = std::env::temp_dir().join(format!("pt-computer-content-{}", ulid::Ulid::new()));
        let registry = ResourceRegistry::open_test(
            &root.join("registry.sqlite"),
            "ptid:test:content",
            "device",
        )
        .unwrap();
        let source = ToolArtifactSource {
            conversation_id: "topic".into(),
            turn_id: "turn".into(),
            attempt_id: "attempt".into(),
            tool_call_id: "call".into(),
            device_id: "device".into(),
            capability_session_id: "session".into(),
            request_id: "request".into(),
            fencing_token: 7,
            role: ToolArtifactRole::Output as i32,
        };
        let control = ExecutionControl::default();
        control
            .retain_output(Arc::new(RegistryOutputCapture::new(
                registry.clone(),
                source.clone(),
            )))
            .unwrap();
        let mut image = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(2, 1)
            .write_to(&mut image, image::ImageFormat::Png)
            .unwrap();
        let bytes = image.into_inner();
        let output = normalize(
            &ClientCapabilityRequest {
                tool_name: "computer_observe".into(),
                tool_call_id: "call".into(),
                ..Default::default()
            },
            "get_window_state",
            ToolResult {
                text: "Original editor observation".into(),
                images: vec![ImageContent {
                    mime_type: "image/png".into(),
                    data_base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
                }],
                structured_json: Some(json!({"title":"Document"}).to_string()),
                is_error: false,
                error_code: None,
                action: None,
                verification: None,
                degraded: false,
                raw_json: String::new(),
            },
            &mut WindowReferences::default(),
            &control,
        )
        .unwrap();
        assert!(output.get("contents").is_none());
        assert_eq!(output["toolName"], "computer_observe");
        assert_eq!(output["callId"], "call");
        assert_eq!(
            output["output"]["contents"]["items"][0]["text"],
            "Original editor observation"
        );
        let resource = &output["output"]["contents"]["items"][1]["resource"];
        let reference = resource["artifact_id"].as_str().unwrap();
        let artifact = registry.resolve_artifact(reference).unwrap();
        assert_eq!(registry.read_tool_artifact(&artifact).unwrap(), bytes);
        assert_eq!(artifact.tool_source.as_ref(), Some(&source));
        assert_eq!(resource["sha256"], artifact.sha256);
        assert_eq!(resource["size"], bytes.len().to_string());
        assert_eq!(output["artifacts"][0]["client_local_ref"], reference);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn original_artifact_size_is_preserved_and_missing_metadata_is_rejected() {
        let mut artifact = json!({
            "client_local_ref":"original","name":"screen.png","mime_type":"image/png",
            "sha256":"original-hash","size":"65536"
        });
        assert_eq!(
            resource_content(&artifact).unwrap()["resource"]["size"],
            "65536"
        );
        artifact["size"] = json!(65536);
        assert_eq!(
            resource_content(&artifact).unwrap()["resource"]["size"],
            "65536"
        );
        artifact["size"] = Value::Null;
        assert!(resource_content(&artifact).is_err());
        artifact["size"] = json!(-1);
        assert!(resource_content(&artifact).is_err());
    }

    #[test]
    fn native_window_identifiers_preserve_the_official_lossless_wire_form() {
        assert_eq!(
            unsigned_integer(&json!("8150598731930175945")),
            Some(8150598731930175945)
        );
        assert_eq!(
            unsigned_integer(&json!(8150598731930175945_u64)),
            Some(8150598731930175945)
        );
        assert_eq!(unsigned_integer(&json!(-1)), None);
        assert_eq!(unsigned_integer(&Value::Null), None);
    }

    #[test]
    fn missing_or_foreign_window_ref_cannot_become_native_input() {
        let mut own = WindowReferences::default();
        own.0.insert(
            "own-window".into(),
            NativeWindow {
                pid: 42,
                window_id: 7,
                app_name: "Editor".into(),
                title: "Document".into(),
            },
        );
        assert!(prepare(
            "computer_click",
            &json!({"window_ref":"foreign","x":10,"y":20}),
            &own,
            "session"
        )
        .is_err());
        assert!(prepare(
            "computer_click",
            &json!({"window_ref":"own-window","x":10,"y":20,"session":"other"}),
            &own,
            "session"
        )
        .is_err());
        let (_, request, _) = prepare(
            "computer_click",
            &json!({"window_ref":"own-window","x":10,"y":20}),
            &own,
            "session",
        )
        .unwrap();
        assert_eq!(
            request["target"],
            json!({"kind":"window","pid":42,"window_id":7})
        );
        assert_eq!(request["delivery_mode"], "background");
        assert_eq!(request["session"], "session");
    }

    #[test]
    fn keyboard_delivery_requires_an_explicit_foreground_request() {
        let mut windows = WindowReferences::default();
        windows.0.insert(
            "editor".into(),
            NativeWindow {
                pid: 42,
                window_id: 7,
                app_name: "Editor".into(),
                title: "Document".into(),
            },
        );
        for (name, arguments) in [
            ("computer_hotkey", json!({"keys":["ctrl","a"]})),
            (
                "computer_press_key",
                json!({"key":"s","modifiers":["ctrl"]}),
            ),
            ("computer_type_text", json!({"text":"Verified"})),
        ] {
            let mut arguments = arguments;
            arguments["window_ref"] = json!("editor");
            let (_, background, _) = prepare(name, &arguments, &windows, "original").unwrap();
            assert_eq!(background["delivery_mode"], "background");
            arguments["delivery_mode"] = json!("foreground");
            let (_, foreground, _) = prepare(name, &arguments, &windows, "original").unwrap();
            assert_eq!(foreground["delivery_mode"], "foreground");
            assert_eq!(foreground["target"], background["target"]);
            assert_eq!(foreground["session"], "original");
            for invalid in [Value::Null, json!("auto"), json!(true)] {
                arguments["delivery_mode"] = invalid;
                assert_eq!(
                    prepare(name, &arguments, &windows, "original")
                        .err()
                        .as_deref(),
                    Some("COMPUTER_DELIVERY_MODE_INVALID")
                );
            }
            arguments["delivery_mode"] = json!("foreground");
            arguments["window_ref"] = json!("foreign");
            assert!(prepare(name, &arguments, &windows, "original").is_err());
        }
    }
}
