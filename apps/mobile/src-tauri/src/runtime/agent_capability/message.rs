use std::sync::{atomic::Ordering, Arc};
use client_capability_core::{control::ExecutionControl, proto::ClientCapabilityRequest};
use serde::Deserialize;
use tauri::{Manager, Runtime};

use crate::messaging::engine::agent_action::AgentTextSend;
use crate::messaging::lifecycle::MobileMessagingRuntime;
use super::{identity::NativeIdentity, WorkerLifetime};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List { query: String, limit: u32 }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read { conversation_id: String, limit: u32 }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Status { conversation_id: String, command_id: String }
enum Operation { List(List), Read(Read), Send(AgentTextSend), Status(Status) }

fn arguments(request: &ClientCapabilityRequest) -> Result<Operation, String> {
    let value: serde_json::Value = serde_json::from_slice(&request.bounded_arguments)
        .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
    if !value.is_object() { return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into()); }
    let error = |_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID".to_string();
    match (request.capability_id.as_str(), request.tool_name.as_str()) {
        ("message.conversations", "local_message_conversations") =>
            serde_json::from_value(value).map(Operation::List).map_err(error),
        ("message.read", "local_message_read") =>
            serde_json::from_value(value).map(Operation::Read).map_err(error),
        ("message.send", "local_message_send") =>
            serde_json::from_value(value).map(Operation::Send).map_err(error),
        ("message.status", "local_message_status") =>
            serde_json::from_value(value).map(Operation::Status).map_err(error),
        _ => Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into()),
    }
}

pub(super) fn execute<R: Runtime>(
    identity: &NativeIdentity<R>, lifetime: Arc<WorkerLifetime>, request: &ClientCapabilityRequest,
    key: Option<&str>, control: Arc<ExecutionControl>, effect: &mut dyn FnMut() -> Result<(), String>,
) -> Result<Vec<u8>, String> {
    let input = arguments(request)?;
    if matches!(input, Operation::Send(_)) != key.is_some() {
        return Err("CLIENT_CAPABILITY_IDEMPOTENCY_REQUIRED".into());
    }
    let live = || {
        if control.cancelled.load(Ordering::Acquire) || lifetime.stopping.load(Ordering::Acquire)
            || super::now_ms()? >= lifetime.expiry.load(Ordering::Acquire)
        {
            return Err("CLIENT_CAPABILITY_CANCELLED".into());
        }
        control.remaining_execution_budget().map(|_| ())
    };
    identity.with_admission(&live)?;
    let output = match input {
        Operation::List(input) => identity.with_admission(|| {
            live()?;
            identity.engine.agent_conversations(&input.query, input.limit)
        })?,
        Operation::Read(input) => identity.with_admission(|| {
            live()?;
            identity.engine.agent_message_page(&input.conversation_id, input.limit)
        })?,
        Operation::Status(input) => identity.with_admission(|| {
            live()?;
            identity.engine.agent_message_status(&input.conversation_id, &input.command_id)
        })?,
        Operation::Send(input) => {
            input.context()?;
            // Original blocking plan/key transports run on this owned native
            // dispatch thread with no account/visibility/engine locks held.
            // Stop or expiry during that wait refuses publication below.
            let result = identity.engine.submit_agent_text(
                key.ok_or("CLIENT_CAPABILITY_IDEMPOTENCY_REQUIRED")?, &input,
                &mut |action| identity.with_admission(|| { live()?; action() }),
                &mut || { live()?; effect() },
            )?;
            identity.with_admission(&live)?;
            // Wake the original retry owner; failure does not undo durability.
            let _ = identity.app.state::<MobileMessagingRuntime>()
                .wake(identity.session.station_peer_id(), identity.session.actor_ptid());
            result
        }
    };
    identity.with_admission(&live)?;
    serde_json::to_vec(&serde_json::json!({ "ok": true, "toolName": request.tool_name,
        "callId": request.tool_call_id, "output": output }))
        .map_err(|_| "CLIENT_CAPABILITY_RESULT_INVALID".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messaging::engine::agent_action::validate_id;
    #[test]
    fn message_methods_require_exact_objects_and_cannot_select_identity_or_paths() {
        let mut request = ClientCapabilityRequest {
            capability_id: "message.read".into(), tool_name: "local_message_read".into(),
            bounded_arguments: br#"{"conversation_id":"direct-1","limit":20}"#.to_vec(), ..Default::default()
        };
        assert!(matches!(arguments(&request).unwrap(), Operation::Read(_)));
        for input in [b"[]".as_slice(), br#"{"conversation_id":"direct-1","limit":20,"actor_ptid":"foreign"}"#,
            br#"{"conversation_id":"direct-1","limit":20,"path":"/private"}"#] {
            request.bounded_arguments = input.to_vec();
            assert!(arguments(&request).is_err());
        }
        request.bounded_arguments = br#"{"conversation_id":"direct-1","limit":20}"#.to_vec();
        request.tool_name = "local_message_send".into();
        assert!(arguments(&request).is_err());
        validate_id("direct-1").unwrap();
        assert!(validate_id(" direct-1").is_err());
    }
}
