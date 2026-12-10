use crate::runtime::reliability_proto::peers_touch::model::agent::v1::{
    conversation_command::Request, Conversation, ConversationCommand, ConversationCommandReceipt,
    RuntimeKind,
};

fn deletion_version(conversation: &Conversation, expected: u64) -> Option<u64> {
    // The original external reset commits before the same deletion transaction
    // advances its Topic revision. Direct-model deletion advances only once.
    let external = conversation
        .runtime_binding
        .as_ref()
        .is_some_and(|binding| binding.runtime_kind == RuntimeKind::ExternalAgent as i32);
    expected.checked_add(if external { 2 } else { 1 })
}

pub(super) fn valid_conversation_receipt(
    command: &ConversationCommand,
    receipt: &ConversationCommandReceipt,
    actor: &str,
) -> bool {
    if receipt.conversations.is_empty()
        || receipt.conversations.iter().any(|conversation| {
            conversation.actor_ptid != actor || conversation.conversation_id.is_empty()
        })
    {
        return false;
    }
    let exact = |id: &str, version: u64, status: Option<&str>| {
        let conversation = &receipt.conversations[0];
        let expected = if status == Some("deleted") {
            deletion_version(conversation, version)
        } else {
            version.checked_add(1)
        };
        receipt.conversations.len() == 1
            && conversation.conversation_id == id.trim()
            && expected == Some(conversation.version)
            && status.is_none_or(|status| conversation.status == status)
    };
    match command.request.as_ref() {
        Some(Request::Create(request)) => {
            receipt.conversations.len() == 1
                && receipt.conversations[0].agent_id == request.agent_id.trim()
                && receipt.conversations[0].version == 1
                && receipt.conversations[0].status == "active"
        }
        Some(Request::Update(request)) => {
            let conversation = &receipt.conversations[0];
            exact(&request.conversation_id, request.expected_version, None)
                && request
                    .title
                    .as_ref()
                    .is_none_or(|value| &conversation.title == value)
                && request
                    .description
                    .as_ref()
                    .is_none_or(|value| &conversation.description == value)
                && request
                    .model_name
                    .as_ref()
                    .is_none_or(|value| conversation.model_name == value.trim())
                && request
                    .provider_id
                    .as_ref()
                    .is_none_or(|value| conversation.provider_id == value.trim())
                && conversation.status != "deleted"
        }
        Some(Request::Archive(request)) => exact(
            &request.conversation_id,
            request.expected_version,
            Some(if request.permanent {
                "deleted"
            } else {
                "archived"
            }),
        ),
        Some(Request::Restore(request)) => exact(
            &request.conversation_id,
            request.expected_version,
            Some("active"),
        ),
        Some(Request::Pin(request)) => {
            exact(&request.conversation_id, request.expected_version, None)
                && receipt.conversations[0].status != "deleted"
                && receipt.conversations[0].meta.get("pinned") == Some(&request.pinned.to_string())
        }
        Some(Request::Reorder(request)) => {
            let mut ids = std::collections::HashSet::new();
            receipt.conversations.len() == request.targets.len()
                && receipt.conversations.iter().all(|conversation| {
                    ids.insert(&conversation.conversation_id)
                        && conversation.status != "deleted"
                        && (conversation.meta.get("pinned").map(String::as_str) == Some("true"))
                            == request.pinned
                        && request.targets.iter().enumerate().any(|(index, target)| {
                            target.conversation_id == conversation.conversation_id
                                && target.expected_version.checked_add(1)
                                    == Some(conversation.version)
                                && conversation.meta.get("sort_order") == Some(&index.to_string())
                        })
                })
        }
        Some(Request::Delete(request)) => {
            let mut ids = std::collections::HashSet::new();
            receipt.conversations.len() == request.targets.len()
                && receipt.conversations.iter().all(|conversation| {
                    ids.insert(&conversation.conversation_id)
                        && conversation.status == "deleted"
                        && request.targets.iter().any(|target| {
                            target.conversation_id.trim() == conversation.conversation_id
                                && deletion_version(conversation, target.expected_version)
                                    == Some(conversation.version)
                        })
                })
        }
        None => false,
    }
}
