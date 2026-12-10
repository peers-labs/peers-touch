use std::sync::atomic::Ordering;
use std::sync::Arc;

use client_capability_core::{control::ExecutionControl, proto::ClientCapabilityRequest};
use serde::Deserialize;
use tauri::Runtime;

use crate::social::public_feed::{prepare_agent_public_text, read_agent_public_head, read_agent_public_command};
use super::{identity::NativeIdentity, native_presentation::wait_for_native, WorkerLifetime};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publish {
    text: String,
    observed_sequence: String,
    observed_event_hash: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Head {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Status { command_id: String }

enum Operation { Head, Publish(Publish), Status(Status) }

fn arguments(request: &ClientCapabilityRequest) -> Result<Operation, String> {
    let value: serde_json::Value = serde_json::from_slice(&request.bounded_arguments)
        .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
    if !value.is_object() { return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into()); }
    match (request.capability_id.as_str(), request.tool_name.as_str()) {
        ("social.public.head", "local_social_public_head") => {
            let _: Head = serde_json::from_slice(&request.bounded_arguments)
                .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
            Ok(Operation::Head)
        }
        ("social.public.publish", "local_social_public_publish") => {
            serde_json::from_slice(&request.bounded_arguments).map(Operation::Publish)
                .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID".into())
        }
        ("social.public.status", "local_social_public_status") => {
            serde_json::from_slice(&request.bounded_arguments).map(Operation::Status)
                .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID".into())
        }
        _ => Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into()),
    }
}

pub(super) fn execute<R: Runtime>(
    identity: &NativeIdentity<R>, lifetime: Arc<WorkerLifetime>, request: &ClientCapabilityRequest,
    key: Option<&str>, control: Arc<ExecutionControl>, effect: &mut dyn FnMut() -> Result<(), String>,
) -> Result<Vec<u8>, String> {
    let input = arguments(request)?;
    if matches!(input, Operation::Publish(_)) != key.is_some() {
        return Err("CLIENT_CAPABILITY_IDEMPOTENCY_REQUIRED".into());
    }
    identity.with_admission(|| Ok(()))?;
    let budget = control.remaining_execution_budget()?;
    let deadline = super::now_ms()?.saturating_add(budget.as_millis() as i64) as u64;
    let mut admit = || {
        identity.validate_reliability_scope()?;
        if control.cancelled.load(Ordering::Acquire) || lifetime.stopping.load(Ordering::Acquire)
            || super::now_ms()? >= lifetime.expiry.load(Ordering::Acquire)
        {
            return Err("CLIENT_CAPABILITY_CANCELLED".into());
        }
        control.remaining_execution_budget()?;
        effect()
    };
    let output = tauri::async_runtime::block_on(async {
        let action = async {
            match input {
                Operation::Publish(input) => {
                    let prepared = prepare_agent_public_text(
                        &identity.app, &identity.session, identity.publication_versions(),
                        key.ok_or("CLIENT_CAPABILITY_IDEMPOTENCY_REQUIRED")?, &input.text,
                        &input.observed_sequence, &input.observed_event_hash,
                    )?;
                    prepared.submit(&identity.app, &mut admit).await
                }
                Operation::Head => read_agent_public_head(
                    &identity.app, &identity.session, identity.publication_versions(),
                ).await,
                Operation::Status(input) => read_agent_public_command(
                    &identity.app, &identity.session, identity.publication_versions(), &input.command_id,
                ),
            }
        };
        // Preserve original Feed error codes. Only a latched publication can
        // be unobserved; read or pre-latch failures cannot claim an effect.
        wait_for_native(async { Ok::<_, String>(action.await) }, &control, &lifetime, deadline).await?
    })?;
    identity.with_admission(|| Ok(()))?;
    serde_json::to_vec(&serde_json::json!({
        "ok": true, "toolName": request.tool_name, "callId": request.tool_call_id, "output": output,
    })).map_err(|_| "CLIENT_CAPABILITY_RESULT_INVALID".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_methods_cannot_alias_or_select_an_actor_path_or_visibility() {
        let mut request = ClientCapabilityRequest {
            capability_id: "social.public.head".into(), tool_name: "local_social_public_head".into(),
            bounded_arguments: b"{}".to_vec(), ..Default::default()
        };
        assert!(matches!(arguments(&request).unwrap(), Operation::Head));
        request.bounded_arguments = b"[]".to_vec();
        assert!(arguments(&request).is_err());
        request.tool_name = "local_social_public_publish".into();
        assert!(arguments(&request).is_err());
        request.capability_id = "social.public.publish".into();
        request.bounded_arguments = br#"{"text":"public","observed_sequence":"0","observed_event_hash":"hash"}"#.to_vec();
        assert!(matches!(arguments(&request).unwrap(), Operation::Publish(input) if input.text == "public"));
        for field in ["actor_ptid", "device_id", "command_id", "path", "visibility"] {
            let mut value: serde_json::Value = serde_json::from_slice(&request.bounded_arguments).unwrap();
            value[field] = "foreign".into();
            let mut foreign = request.clone();
            foreign.bounded_arguments = serde_json::to_vec(&value).unwrap();
            assert!(arguments(&foreign).is_err(), "{field}");
        }
    }
}
