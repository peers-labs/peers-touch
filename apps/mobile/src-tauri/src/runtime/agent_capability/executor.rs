use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;

use client_capability_core::control::ExecutionControl;
use client_capability_core::fenced_executor::{CapabilityContract, CapabilityExecutor};
use client_capability_core::proto::ClientCapabilityRequest;
use client_capability_core::resource_registry::LocalResource;
use serde::Deserialize;
use tauri::{Manager, Runtime};
use tauri_plugin_peers_platform_permissions::{NativeSystemActionState, PlatformPermissions};
use tauri_plugin_peers_platform_permissions::native_action_control::NativeActionControl;

use super::identity::NativeIdentity;

pub(super) fn contracts() -> Vec<CapabilityContract> {
    if !cfg!(any(target_os = "android", target_os = "ios")) { return vec![]; }
    native_contracts()
}

fn builtin_version(capability_id: &str) -> String {
    static CATALOG: OnceLock<serde_json::Value> = OnceLock::new();
    let catalog = CATALOG.get_or_init(|| serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"), "/../../../packages/agent-tool-contracts/catalog.json"
    ))).expect("compiled builtin tool catalog"));
    catalog["tools"].as_array().expect("compiled builtin tool definitions").iter()
        .find(|tool| tool["capabilityId"] == capability_id && tool["executionOwner"] == "desktop-rust")
        .and_then(|tool| tool["version"].as_str())
        .expect("compiled native capability version").to_owned()
}

fn native_contracts() -> Vec<CapabilityContract> {
    // Limits and implemented methods belong to this native executor; versions
    // come from the same authored asset as Station and Desktop.
    vec![CapabilityContract {
        capability_id: "message.conversations".into(), schema_version: builtin_version("message.conversations"),
        max_argument_bytes: 4096, max_result_bytes: 64 * 1024,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "message.read".into(), schema_version: builtin_version("message.read"),
        max_argument_bytes: 1024, max_result_bytes: 400 * 1024,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "message.status".into(), schema_version: builtin_version("message.status"),
        max_argument_bytes: 1024, max_result_bytes: 4096,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "message.send".into(), schema_version: builtin_version("message.send"),
        max_argument_bytes: 100 * 1024, max_result_bytes: 4096,
        supports_external_idempotency: true,
    }, CapabilityContract {
        capability_id: "clipboard.write".into(), schema_version: builtin_version("clipboard.write"),
        max_argument_bytes: 70 * 1024, max_result_bytes: 1024,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "clipboard.read".into(), schema_version: builtin_version("clipboard.read"),
        max_argument_bytes: 1024, max_result_bytes: 400 * 1024,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "camera.capture".into(), schema_version: builtin_version("camera.capture"),
        max_argument_bytes: 1024, max_result_bytes: 8 * 1024,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "share.file".into(), schema_version: builtin_version("share.file"),
        max_argument_bytes: 4096, max_result_bytes: 4096,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "social.public.head".into(), schema_version: builtin_version("social.public.head"),
        max_argument_bytes: 1024, max_result_bytes: 4096,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "social.public.status".into(), schema_version: builtin_version("social.public.status"),
        max_argument_bytes: 1024, max_result_bytes: 4096,
        supports_external_idempotency: false,
    }, CapabilityContract {
        capability_id: "social.public.publish".into(), schema_version: builtin_version("social.public.publish"),
        max_argument_bytes: 100 * 1024, max_result_bytes: 4096,
        supports_external_idempotency: true,
    }]
}

pub(super) struct NativeExecutor<'a, R: Runtime>(pub &'a NativeIdentity<R>, pub Arc<super::WorkerLifetime>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CopyText { text: String }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadText {}

impl<R: Runtime> CapabilityExecutor for NativeExecutor<'_, R> {
    fn contract(&self, capability_id: &str) -> Option<CapabilityContract> {
        contracts().into_iter().find(|contract| contract.capability_id == capability_id)
    }

    fn execution_error_is_indeterminate(&self, request: &ClientCapabilityRequest, error: &str) -> bool {
        matches!(request.capability_id.as_str(), "social.public.publish" | "message.send") ||
        matches!(error, "CLIENT_CAPABILITY_NATIVE_DEADLINE" | "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE"
            | "CLIENT_CAPABILITY_NATIVE_PENDING_CANCELLED" | "CLIENT_CAPABILITY_NATIVE_CALLBACK_STALE")
    }

    fn execute(
        &self, _request: &ClientCapabilityRequest, _resources: &[LocalResource],
        _key: Option<&str>, _effect: &mut dyn FnMut() -> Result<(), String>,
    ) -> Result<Vec<u8>, String> {
        Err("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED".into())
    }

    fn execute_with_control(
        &self, request: &ClientCapabilityRequest, resources: &[LocalResource],
        key: Option<&str>, effect: &mut dyn FnMut() -> Result<(), String>,
        control: Option<Arc<ExecutionControl>>,
    ) -> Result<Vec<u8>, String> {
        if !resources.is_empty() {
            return Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into());
        }
        if request.capability_id.starts_with("social.public.") {
            return super::social::execute(
                self.0, self.1.clone(), request, key,
                control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?, effect,
            );
        }
        if request.capability_id.starts_with("message.") {
            return super::message::execute(
                self.0, self.1.clone(), request, key,
                control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?, effect,
            );
        }
        if key.is_some() { return Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into()); }
        if request.capability_id == "camera.capture" {
            return super::camera::execute(
                self.0, self.1.clone(), request,
                control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?, effect,
            );
        }
        if request.capability_id == "share.file" {
            return super::share::execute(
                self.0, self.1.clone(), request,
                control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?, effect,
            );
        }
        let text = clipboard_arguments(request)?;
        let control = control.ok_or("CLIENT_CAPABILITY_EXECUTION_CONTROL_REQUIRED")?;
        let plugin = self.0.app.state::<PlatformPermissions<R>>();
        let budget = control.remaining_execution_budget()?.min(Duration::from_secs(2));
        let observation = tauri::async_runtime::block_on(async {
            tokio::time::timeout(budget, plugin.observe_lifecycle()).await
        }).map_err(|_| "CLIENT_CAPABILITY_NATIVE_DEADLINE")?
            .map_err(|_| "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE")?;
        if observation.state != "foreground" || observation.sequence == 0 {
            return Err("CLIENT_CAPABILITY_NATIVE_ADMISSION_CLOSED".into());
        }
        self.0.with_admission(|| {
            if control.cancelled.load(Ordering::Acquire) {
                return Err("CLIENT_CAPABILITY_CANCELLED".into());
            }
            let budget = control.remaining_execution_budget()?.min(Duration::from_secs(2));
            let deadline = super::now_ms()?.saturating_add(budget.as_millis() as i64);
            let current = control.clone();
            let lifetime = self.1.clone();
            let native_control = NativeActionControl::retain(move || {
                !current.cancelled.load(Ordering::Acquire)
                    && !lifetime.stopping.load(Ordering::Acquire)
                    && super::now_ms().is_ok_and(|now| now < lifetime.expiry.load(Ordering::Acquire))
                    && current.remaining_execution_budget().is_ok()
            })?;
            effect()?;
            let outcome = tauri::async_runtime::block_on(async {
                tokio::time::timeout(budget, plugin.execute_capability_clipboard(
                    text.as_deref(), deadline as u64, observation.sequence, &native_control,
                )).await
            }).map_err(|_| "CLIENT_CAPABILITY_NATIVE_DEADLINE")?
                .map_err(|_| "CLIENT_CAPABILITY_NATIVE_UNAVAILABLE")?;
            if outcome.state != NativeSystemActionState::Completed {
                return Err("CLIENT_CAPABILITY_NATIVE_ACTION_NOT_COMPLETED".into());
            }
            // The original receipt still belongs to this account if the OS
            // effect wins the Stop race. Core owns durable terminal settlement.
            let output = if let Some(text) = &text {
                serde_json::json!({ "written": true, "bytes": text.len() })
            } else {
                let text = outcome.text.ok_or("CLIENT_CAPABILITY_NATIVE_RESULT_MISSING")?;
                if text.len() > 64 * 1024 { return Err("CLIENT_CAPABILITY_NATIVE_RESULT_TOO_LARGE".into()); }
                serde_json::json!({ "text": text })
            };
            serde_json::to_vec(&serde_json::json!({
                "ok": true, "toolName": request.tool_name, "callId": request.tool_call_id,
                "output": output,
            }))
                .map_err(|_| "CLIENT_CAPABILITY_RESULT_INVALID".into())
        })
    }
}

fn clipboard_arguments(request: &ClientCapabilityRequest) -> Result<Option<String>, String> {
    let input: serde_json::Value = serde_json::from_slice(&request.bounded_arguments)
        .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
    if !input.is_object() { return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into()); }
    match (request.capability_id.as_str(), request.tool_name.as_str()) {
        ("clipboard.write", "local_clipboard_write") => {
            let input: CopyText = serde_json::from_slice(&request.bounded_arguments)
                .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
            if input.text.is_empty() || input.text.len() > 64 * 1024 {
                return Err("CLIENT_CAPABILITY_ARGUMENTS_INVALID".into());
            }
            Ok(Some(input.text))
        }
        ("clipboard.read", "local_clipboard_read") => {
            let _: ReadText = serde_json::from_slice(&request.bounded_arguments)
                .map_err(|_| "CLIENT_CAPABILITY_ARGUMENTS_INVALID")?;
            Ok(None)
        }
        _ => Err("CLIENT_CAPABILITY_NATIVE_METHOD_UNAVAILABLE".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_contracts_publish_the_new_version_without_legacy_fallback() {
        for id in ["clipboard.read", "clipboard.write"] {
            let contract = native_contracts().into_iter()
                .find(|contract| contract.capability_id == id).unwrap();
            assert_eq!(contract.schema_version, "2");
            assert!(!contract.supports_external_idempotency);
        }
    }

    #[test]
    fn clipboard_methods_cannot_alias_each_other_or_carry_foreign_arguments() {
        let mut read = ClientCapabilityRequest { capability_id: "clipboard.read".into(),
            tool_name: "local_clipboard_read".into(), bounded_arguments: b"{}".to_vec(),
            ..Default::default() };
        assert!(clipboard_arguments(&read).unwrap().is_none());
        read.bounded_arguments = b"[]".to_vec();
        assert!(clipboard_arguments(&read).is_err());
        read.bounded_arguments = br#"{"text":"private"}"#.to_vec();
        assert!(clipboard_arguments(&read).is_err());
        read.tool_name = "local_clipboard_write".into();
        assert!(clipboard_arguments(&read).is_err());
        read.capability_id = "clipboard.write".into();
        assert_eq!(clipboard_arguments(&read).unwrap().as_deref(), Some("private"));
        read.bounded_arguments = serde_json::to_vec(&serde_json::json!({ "text": "文".repeat(22_000) })).unwrap();
        assert!(clipboard_arguments(&read).is_err());
    }
}
