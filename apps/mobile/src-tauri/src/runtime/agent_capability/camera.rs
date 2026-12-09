use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use client_capability_core::control::ExecutionControl;
use client_capability_core::proto::{ClientCapabilityRequest, ToolArtifactRole};
use tauri::{Manager, Runtime};
use tauri_plugin_peers_platform_permissions::{
    native_action_control::NativeActionControl, NativeMediaPickRequest, PlatformPermissions,
};

use super::identity::NativeIdentity;
use super::WorkerLifetime;
use super::native_presentation::wait_for_native;

pub(super) fn validate(request: &ClientCapabilityRequest) -> Result<(), String> {
    if request.capability_id != "camera.capture" || request.tool_name != "local_camera_capture" {
        return Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into());
    }
    let input: serde_json::Value = serde_json::from_slice(&request.bounded_arguments)
        .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
    if input.as_object().is_none_or(|input| !input.is_empty()) {
        return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into());
    }
    Ok(())
}

pub(super) fn execute<R: Runtime>(
    identity: &NativeIdentity<R>, lifetime: Arc<WorkerLifetime>, request: &ClientCapabilityRequest,
    control: Arc<ExecutionControl>, effect: &mut dyn FnMut() -> Result<(), String>,
) -> Result<Vec<u8>, String> {
    validate(request)?;
    let plugin = identity.app.state::<PlatformPermissions<R>>();
    let budget = control.remaining_execution_budget()?.min(Duration::from_secs(2));
    let observation = tauri::async_runtime::block_on(async {
        tokio::time::timeout(budget, plugin.observe_lifecycle()).await
    }).map_err(|_| "CLIENT_CAPABILITY_NATIVE_DEADLINE")?
        .map_err(|_| "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE")?;
    if observation.state != "foreground" || observation.sequence == 0 {
        return Err("CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED".into());
    }
    let budget = control.remaining_execution_budget()?.min(Duration::from_secs(300));
    let deadline = super::now_ms()?.saturating_add(budget.as_millis() as i64) as u64;
    let generation = crate::platform::lifecycle_bridge::current_generation();
    // Native picker IDs follow its original ULID contract. The outer request,
    // result and artifact source retain Station's immutable request identity.
    let native_request_id = ulid::Ulid::new().to_string();
    let current = control.clone();
    let native_lifetime = lifetime.clone();
    let native_control = identity.with_admission(|| {
        if control.cancelled.load(Ordering::Acquire) { return Err("CLIENT_CAPABILITY_CANCELLED".into()); }
        let native_control = NativeActionControl::retain(move || {
            !current.cancelled.load(Ordering::Acquire) && !native_lifetime.stopping.load(Ordering::Acquire)
                && super::now_ms().is_ok_and(|now| now < native_lifetime.expiry.load(Ordering::Acquire))
                && current.remaining_execution_budget().is_ok()
        })?;
        effect()?;
        Ok(native_control)
    })?;
    // No account, Messaging or foreground lock is held while a user chooses.
    let kinds = vec!["image".into()];
    let response = tauri::async_runtime::block_on(async {
        wait_for_native(plugin.pick_media(NativeMediaPickRequest {
            request_id: &native_request_id, surface_kind: "agent_attachment", capability: "camera",
            lifecycle_generation: generation, deadline_ms: deadline, accepted_media_kinds: &kinds,
            max_item_count: 1, max_total_bytes: 10 * 1024 * 1024,
            capability_sequence: Some(observation.sequence), capability_control: Some(native_control.token()),
        }), &control, &lifetime, deadline).await
    })?;
    let selection = crate::platform::media_picker::CapabilityCameraSelection(response);
    match selection.0.outcome.as_str() {
        "selected" => {}
        "cancelled" => return Err("CLIENT_CAPABILITY_CAMERA_CANCELLED".into()),
        "permission_required" => return Err("CLIENT_CAPABILITY_CAMERA_PERMISSION_REQUIRED".into()),
        "expired" => return Err("CLIENT_CAPABILITY_NATIVE_DEADLINE".into()),
        _ => return Err("CLIENT_CAPABILITY_CAMERA_NOT_COMPLETED".into()),
    }
    identity.with_admission(|| {
        crate::platform::media_picker::retain_capability_camera(
            &identity.app, &identity.session, &native_request_id, generation, deadline, &selection.0,
            |name, mime, bytes| {
                if control.cancelled.load(Ordering::Acquire) {
                    return Err("CLIENT_CAPABILITY_CANCELLED".into());
                }
                control.remaining_execution_budget()?;
                let resource = control.retain_resource(name, mime, ToolArtifactRole::Output, bytes)?;
                serde_json::to_vec(&serde_json::json!({
                    "ok": true, "toolName": request.tool_name, "callId": request.tool_call_id,
                    "output": { "state": "selected", "artifacts": [resource] },
                })).map_err(|_| "CLIENT_CAPABILITY_RESULT_INVALID".into())
            },
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_has_no_path_permission_or_other_tool_arguments() {
        let mut request = ClientCapabilityRequest {
            capability_id: "camera.capture".into(), tool_name: "local_camera_capture".into(),
            bounded_arguments: b"{}".to_vec(), ..Default::default()
        };
        validate(&request).unwrap();
        for input in [br#"{"path":"/private"}"#.as_slice(), br#"{"grant":true}"#, b"null", b"[]"] {
            request.bounded_arguments = input.to_vec();
            assert!(validate(&request).is_err());
        }
        request.bounded_arguments = b"{}".to_vec();
        request.tool_name = "local_clipboard_read".into();
        assert!(validate(&request).is_err());
    }

}
