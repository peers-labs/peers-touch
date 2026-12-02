use super::*;

/// MCP's wire content becomes proto-defined content plus retained originals.
/// URI labels never trigger a filesystem/network read.
pub(super) fn normalize_tool_contents(mut output: Value, control: &ExecutionControl) -> Result<Value, String> {
    use base64::Engine;
    use crate::model::agent::ToolArtifactRole;
    let object = output.as_object_mut().ok_or("MCP_RESULT_OBJECT_REQUIRED")?;
    let raw = object.remove("content").unwrap_or_else(|| json!([]));
    let parts = raw.as_array().ok_or("MCP_CONTENT_ARRAY_REQUIRED")?;
    if parts.len() > 128 { return Err("MCP_CONTENT_COUNT_EXCEEDED".into()); }
    let mut items = Vec::new();
    let mut artifacts = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        let kind = part.get("type").and_then(Value::as_str).ok_or("MCP_CONTENT_TYPE_REQUIRED")?;
        let (bytes, mime) = match kind {
            "text" => {
                let text = part.get("text").and_then(Value::as_str).ok_or("MCP_TEXT_REQUIRED")?;
                if text.len() <= 8 * 1024 {
                    items.push(json!({"text":text}));
                    continue;
                }
                (text.as_bytes().to_vec(), "text/plain".to_string())
            }
            "image" | "audio" => {
                let data = part.get("data").and_then(Value::as_str).ok_or("MCP_MEDIA_DATA_REQUIRED")?;
                let mime = part.get("mimeType").and_then(Value::as_str).ok_or("MCP_MEDIA_MIME_REQUIRED")?;
                (base64::engine::general_purpose::STANDARD.decode(data)
                    .map_err(|_| "MCP_MEDIA_BASE64_INVALID")?, mime.to_string())
            }
            "resource" => {
                let resource = part.get("resource").ok_or("MCP_EMBEDDED_RESOURCE_REQUIRED")?;
                let mime = resource.get("mimeType").and_then(Value::as_str).unwrap_or("text/plain");
                let bytes = if let Some(text) = resource.get("text").and_then(Value::as_str) {
                    text.as_bytes().to_vec()
                } else {
                    let data = resource.get("blob").and_then(Value::as_str).ok_or("MCP_RESOURCE_BODY_REQUIRED")?;
                    base64::engine::general_purpose::STANDARD.decode(data)
                        .map_err(|_| "MCP_RESOURCE_BASE64_INVALID")?
                };
                (bytes, mime.to_string())
            }
            "resource_link" => {
                let name = part.get("name").and_then(Value::as_str).unwrap_or("resource");
                let uri = part.get("uri").and_then(Value::as_str).ok_or("MCP_RESOURCE_URI_REQUIRED")?;
                items.push(json!({"text":format!("{name}: {uri}")}));
                continue;
            }
            _ => return Err("MCP_CONTENT_TYPE_UNSUPPORTED".into()),
        };
        if mime.len() > 255 || mime.chars().any(char::is_control) || !mime.contains('/') {
            return Err("MCP_RESOURCE_MIME_INVALID".into());
        }
        let mime = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        let extension = match mime.as_str() {
            "text/plain" => "txt", "text/markdown" => "md", "application/json" => "json",
            "text/csv" => "csv", "text/tab-separated-values" => "tsv",
            "application/x-ndjson" => "ndjson", "application/yaml" | "text/yaml" => "yaml",
            "application/toml" => "toml", "application/xml" | "text/xml" => "xml",
            "image/png" => "png", "image/jpeg" => "jpg", "image/webp" => "webp",
            "audio/wav" => "wav", "audio/mpeg" => "mp3", _ => "bin",
        };
        let artifact = control.retain_resource(&format!("mcp-content-{}.{extension}", index+1),
            &mime, ToolArtifactRole::McpResource, &bytes)?;
        items.push(json!({"resource":{
            "artifact_id":artifact["client_local_ref"], "name":artifact["name"],
            "mime_type":artifact["mime_type"], "size":bytes.len().to_string(),
            "sha256":artifact["sha256"],
        }}));
        artifacts.push(artifact);
    }
    object.insert("contents".into(), json!({"items":items}));
    // A server-supplied artifact array cannot introduce a local reference.
    object.insert("artifacts".into(), Value::Array(artifacts));
    Ok(output)
}
