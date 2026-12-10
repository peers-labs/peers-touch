use serde_json::Value;
use std::sync::OnceLock;

const CATALOG: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../packages/agent-tool-contracts/catalog.json"
));

fn catalog() -> &'static Value {
    static DEFINITIONS: OnceLock<Value> = OnceLock::new();
    DEFINITIONS
        .get_or_init(|| serde_json::from_str(CATALOG).expect("compiled builtin tool catalog"))
}

pub(super) fn registry_entries() -> Vec<Value> {
    catalog()["tools"]
        .as_array()
        .expect("compiled builtin tool definitions")
        .iter()
        .map(|definition| {
            let mut entry = definition.clone();
            entry["displayName"] = definition["name"].clone();
            entry["source"] = Value::from("builtin");
            // This field describes executable placement, not an authority grant.
            entry["executable"] = Value::from(
                definition["executionOwner"] == "desktop-rust" && supports_desktop(definition),
            );
            entry["enabled"] = Value::from(true);
            entry
        })
        .collect()
}

pub(super) fn local_tool_name(capability_id: &str, tool_name: &str) -> Option<String> {
    catalog()["tools"]
        .as_array()?
        .iter()
        .find(|tool| {
            tool["capabilityId"] == capability_id
                && tool["name"] == tool_name
                && tool["executionOwner"] == "desktop-rust"
                && supports_desktop(tool)
                && tool["category"] != "browser"
                && tool["category"] != "computer"
        })
        .and_then(|tool| tool["name"].as_str())
        .map(str::to_owned)
}

fn supports_desktop(definition: &Value) -> bool {
    definition.get("nativePlatforms").is_none_or(|platforms| {
        platforms.as_array().is_some_and(|platforms| platforms.iter().any(|platform| platform == "desktop"))
    })
}

pub(super) fn capability_version(capability_id: &str) -> Option<String> {
    catalog()["tools"].as_array()?.iter()
        .find(|tool| tool["capabilityId"] == capability_id)
        .and_then(|tool| tool["version"].as_str()).map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn compiled_directory_has_unique_definitions_and_valid_toolsets() {
        let entries = registry_entries();
        let names = entries
            .iter()
            .map(|entry| entry["name"].as_str().unwrap())
            .collect::<BTreeSet<_>>();
        assert_eq!(names.len(), entries.len());
        for entry in &entries {
            assert_eq!(entry["schema"]["type"], "object");
            assert!(entry["schema"]["properties"].is_object());
            assert!(!entry["description"].as_str().unwrap().is_empty());
        }
        assert_eq!(capability_version("filesystem.read").as_deref(), Some("2"));
        assert_eq!(capability_version("shell.allowlist").as_deref(), Some("2"));
        for entry in &entries {
            if entry["capabilityId"] == "shell.allowlist" {
                assert_eq!(entry["version"], "2");
            }
        }
        for toolset in catalog()["toolsets"].as_object().unwrap().values() {
            for name in toolset.as_array().unwrap() {
                assert!(names.contains(name.as_str().unwrap()));
            }
        }
    }

    #[test]
    fn mobile_native_definitions_do_not_become_desktop_execution() {
        let entries = registry_entries();
        for (name, capability) in [("local_camera_capture", "camera.capture"), ("local_artifact_share", "share.file"),
            ("local_social_public_head", "social.public.head"), ("local_social_public_publish", "social.public.publish"),
            ("local_social_public_status", "social.public.status"),
            ("local_message_conversations", "message.conversations"), ("local_message_read", "message.read"),
            ("local_message_send", "message.send"), ("local_message_status", "message.status")] {
            let definition = entries.iter().find(|entry| entry["name"] == name).unwrap();
            assert_eq!(definition["executable"], false);
            assert!(local_tool_name(capability, name).is_none());
            assert_eq!(capability_version(capability).as_deref(), Some("1"));
        }
        assert_eq!(local_tool_name("clipboard.read", "local_clipboard_read").as_deref(), Some("local_clipboard_read"));
    }
}
