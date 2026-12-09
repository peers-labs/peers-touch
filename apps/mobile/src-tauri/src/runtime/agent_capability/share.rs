use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use client_capability_core::control::ExecutionControl;
use client_capability_core::proto::ClientCapabilityRequest;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tauri::{Manager, Runtime};
use tauri_plugin_peers_platform_permissions::{
    native_action_control::NativeActionControl, NativeFileActionRequest, NativeFileActionOutcome,
    NativeSystemActionState, PlatformPermissions,
};

use crate::runtime::station_transport::artifact::{self, ArtifactTarget};
use super::{identity::NativeIdentity, native_presentation::wait_for_native, WorkerLifetime};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ShareArguments {
    conversation_id: String,
    artifact_id: String,
    version_id: String,
}

fn target(request: &ClientCapabilityRequest) -> Result<ArtifactTarget, String> {
    if request.capability_id != "share.file" || request.tool_name != "local_artifact_share" {
        return Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into());
    }
    let input: ShareArguments = serde_json::from_slice(&request.bounded_arguments)
        .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
    if input.conversation_id.is_empty() || input.conversation_id != request.conversation_id || input.artifact_id.is_empty()
        || [&input.conversation_id, &input.artifact_id, &input.version_id].into_iter()
            .any(|id| id.len() > 256 || id.chars().any(char::is_control)) {
        return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into());
    }
    Ok(ArtifactTarget { conversation_id: input.conversation_id,
        artifact_id: input.artifact_id, version_id: input.version_id })
}

fn result(
    request: &ClientCapabilityRequest, target: &ArtifactTarget, native_id: &str,
    outcome: NativeFileActionOutcome, name: &str, mime: &str, sha256: &str,
) -> Result<Vec<u8>, String> {
    if outcome.request_id != native_id {
        return Err("CLIENT_CAPABILITY_NATIVE_CALLBACK_STALE".into());
    }
    if outcome.reason.as_deref() == Some("capability_admission_closed") {
        return Err("CLIENT_CAPABILITY_NATIVE_PENDING_CANCELLED".into());
    }
    let state = match outcome.state {
        NativeSystemActionState::Completed => "handed_off",
        NativeSystemActionState::Cancelled => "cancelled",
        NativeSystemActionState::Unavailable => "unavailable",
        NativeSystemActionState::Failed => "failed",
    };
    serde_json::to_vec(&serde_json::json!({
        "ok": outcome.state == NativeSystemActionState::Completed,
        "toolName": request.tool_name, "callId": request.tool_call_id,
        "output": { "state": state, "delivery_confirmed": false,
            "conversation_id": target.conversation_id, "artifact_id": target.artifact_id,
            "version_id": target.version_id, "name": name, "mime_type": mime, "sha256": sha256 },
    })).map_err(|_| "CLIENT_CAPABILITY_RESULT_INVALID".into())
}

pub(super) fn execute<R: Runtime>(
    identity: &NativeIdentity<R>, lifetime: Arc<WorkerLifetime>, request: &ClientCapabilityRequest,
    control: Arc<ExecutionControl>, effect: &mut dyn FnMut() -> Result<(), String>,
) -> Result<Vec<u8>, String> {
    let target = target(request)?;
    identity.with_admission(|| Ok(()))?;
    let original = tauri::async_runtime::block_on(async {
        let budget = control.remaining_execution_budget()?;
        wait_for_native(artifact::read(
            &identity.session, identity.session.actor_ptid(), &target,
        ), &control, &lifetime, super::now_ms()?.saturating_add(budget.as_millis() as i64) as u64).await
    })?;
    let root = identity.app.path().app_cache_dir()
        .map_err(|_| "CLIENT_CAPABILITY_ARTIFACT_UNAVAILABLE")?.join("peers-touch-file-handoff");
    let mut copy = original.stage_copy(&root).map_err(|_| "CLIENT_CAPABILITY_ARTIFACT_UNAVAILABLE")?;
    let path = copy.path().to_str().ok_or("CLIENT_CAPABILITY_ARTIFACT_UNAVAILABLE")?.to_string();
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
    let native_id = ulid::Ulid::new().to_string();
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
    // A lost callback may follow an external app's read. Retain by the original
    // capacity/24h policy even when the original ledger settles unknown.
    copy.retain_external_handoff();
    let outcome = tauri::async_runtime::block_on(wait_for_native(
        plugin.execute_file_action(NativeFileActionRequest {
            request_id: &native_id, kind: "share", local_path: &path, mime_type: &original.mime,
            deadline_ms: deadline, capability_sequence: Some(observation.sequence),
            capability_control: Some(native_control.token()),
        }), &control, &lifetime, deadline,
    ))?;
    result(request, &target, &native_id, outcome, &original.name, &original.mime,
        &format!("{:x}", Sha256::digest(&original.bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn share_requires_the_original_topic_and_exact_version_without_paths_or_urls() {
        let mut request = ClientCapabilityRequest { capability_id: "share.file".into(),
            tool_name: "local_artifact_share".into(), conversation_id: "topic".into(),
            bounded_arguments: br#"{"conversation_id":"topic","artifact_id":"file","version_id":"v1"}"#.to_vec(),
            ..Default::default() };
        assert_eq!(target(&request).unwrap().version_id, "v1");
        for input in [
            br#"{"conversation_id":"other","artifact_id":"file","version_id":"v1"}"#.as_slice(),
            br#"{"conversation_id":"topic","artifact_id":"file"}"#,
            br#"{"conversation_id":"topic","artifact_id":"file","version_id":"v1","path":"/private"}"#,
            br#"{"conversation_id":"topic","artifact_id":"file","version_id":"v1","url":"https://example.org"}"#,
            b"[]",
        ] {
            request.bounded_arguments = input.to_vec();
            assert!(target(&request).is_err());
        }
    }

    #[test]
    fn system_completion_cannot_claim_external_delivery_or_consume_another_callback() {
        let request = ClientCapabilityRequest { tool_name: "local_artifact_share".into(), ..Default::default() };
        let target = ArtifactTarget { conversation_id: "topic".into(), artifact_id: "file".into(), version_id: "v1".into() };
        let outcome = |id: &str, state| NativeFileActionOutcome { request_id: id.into(), state, reason: None };
        assert!(result(&request, &target, "native", outcome("late", NativeSystemActionState::Completed),
            "file.txt", "text/plain", "hash").is_err());
        for (state, expected) in [(NativeSystemActionState::Completed, "handed_off"),
            (NativeSystemActionState::Cancelled, "cancelled"), (NativeSystemActionState::Failed, "failed")] {
            let value: serde_json::Value = serde_json::from_slice(&result(&request, &target, "native",
                outcome("native", state), "file.txt", "text/plain", "hash").unwrap()).unwrap();
            assert_eq!(value["output"]["state"], expected);
            assert_eq!(value["output"]["delivery_confirmed"], false);
            assert_eq!(value["output"]["version_id"], "v1");
        }
    }
}
