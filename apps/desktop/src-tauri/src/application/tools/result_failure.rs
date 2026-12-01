use super::ToolError;
use crate::model::agent::ToolExecutionFailure;
use serde_json::{json, Value};

const MAX_FAILURE_CHARS: usize = 2_000;

pub(crate) fn builtin_failure_result(tool: &str, call_id: &str, error: &ToolError) -> Value {
    let failure = ToolExecutionFailure {
        code: error.code.to_string(),
        message: error.message.chars().take(MAX_FAILURE_CHARS).collect(),
        recovery_hint: match error.code {
            super::ERR_PATH_OUTSIDE_ROOT => "Choose a real file inside the approved workspace and use its relative path.",
            super::ERR_COMMAND_NOT_ALLOWED => "Use an allowed command or ask the device user to change the session's shell permission.",
            super::ERR_COMMAND_TIMEOUT => "Inspect the command's output before requesting another execution.",
            _ if tool == "local_file_edit" => "Read the current file and supply an exact replacement that occurs once.",
            _ if tool == "local_file_write" => "Check the named parent or target and choose a writable regular file in the workspace.",
            _ => "Use the specific failure reason to correct the next tool request.",
        }.to_string(),
    };
    json!({
        "ok": false,
        "toolName": tool,
        "callId": call_id,
        "failure": {
            "code": failure.code,
            "message": failure.message,
            "recovery_hint": failure.recovery_hint,
        },
    })
}

/// Only the original qualified builtin envelope can classify its receipt.
/// Arbitrary tool output with an `error` key is not a terminal failure claim.
pub(crate) fn builtin_result_failure(
    bytes: &[u8],
    tool_name: &str,
    call_id: &str,
) -> Option<ToolExecutionFailure> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    if value.get("ok")?.as_bool()? != false
        || value.get("toolName")?.as_str()? != tool_name
        || value.get("callId")?.as_str()? != call_id
    {
        return None;
    }
    let failure = value.get("failure")?;
    let code = failure.get("code")?.as_str()?;
    if !matches!(code, super::ERR_PATH_OUTSIDE_ROOT | super::ERR_COMMAND_NOT_ALLOWED
        | super::ERR_COMMAND_TIMEOUT | super::ERR_EXECUTION_FAILED)
    {
        return None;
    }
    let message = failure.get("message")?.as_str()?;
    let recovery_hint = failure.get("recovery_hint")?.as_str()?;
    if message.is_empty() || message.chars().count() > MAX_FAILURE_CHARS
        || recovery_hint.chars().count() > MAX_FAILURE_CHARS
    {
        return None;
    }
    Some(ToolExecutionFailure {
        code: code.to_string(), message: message.to_string(), recovery_hint: recovery_hint.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_specific_reason_and_qualified_call() {
        let error = ToolError::execution_failed("parent 'docs' is a file; choose another directory");
        let bytes = serde_json::to_vec(&builtin_failure_result("local_file_write", "call-1", &error)).unwrap();
        let failure = builtin_result_failure(&bytes, "local_file_write", "call-1").unwrap();
        assert_eq!(failure.message, error.message);
        assert!(!failure.recovery_hint.is_empty());
        assert!(builtin_result_failure(&bytes, "local_file_edit", "call-1").is_none());
        assert!(builtin_result_failure(&bytes, "local_file_write", "other-call").is_none());
    }

    #[test]
    fn bounds_unicode_without_changing_failure_code() {
        let error = ToolError::execution_failed("错".repeat(10_000));
        let bytes = serde_json::to_vec(&builtin_failure_result("local_file_write", "call-1", &error)).unwrap();
        let failure = builtin_result_failure(&bytes, "local_file_write", "call-1").unwrap();
        assert_eq!(failure.message.chars().count(), MAX_FAILURE_CHARS);
        assert_eq!(failure.code, super::super::ERR_EXECUTION_FAILED);
    }

    #[test]
    fn arbitrary_error_output_is_not_a_receipt_failure() {
        for raw in [r#"{"error":"failed"}"#, r#"{"ok":true}"#, r#"{"ok":false,"failure":{}}"#] {
            assert!(builtin_result_failure(raw.as_bytes(), "local_file_write", "call-1").is_none());
        }
    }
}
