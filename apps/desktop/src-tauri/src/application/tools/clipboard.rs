use super::{required_string, ToolError};
use serde_json::{json, Value};

pub(super) fn execute_clipboard_read() -> Result<Value, ToolError> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard is unavailable: {error}"))
    })?;
    let text = clipboard.get_text().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard read failed: {error}"))
    })?;
    Ok(json!({ "text": text }))
}

pub(super) fn execute_clipboard_write(arguments: &Value) -> Result<Value, ToolError> {
    let text = required_string(arguments, "text").map_err(ToolError::execution_failed)?;
    let mut clipboard = arboard::Clipboard::new().map_err(|error| {
        ToolError::execution_failed(format!("native clipboard is unavailable: {error}"))
    })?;
    clipboard.set_text(text.clone()).map_err(|error| {
        ToolError::execution_failed(format!("native clipboard write failed: {error}"))
    })?;
    Ok(json!({ "written": true, "bytes": text.len() }))
}
