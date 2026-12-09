use crate::runtime::reliability::{ReliabilityError, ReliabilityResult};
use crate::runtime::reliability_proto::peers_touch::model::{
    agent::v1::{agent_command, conversation_command},
    mobile::v1::AgentDraftPayload,
};

pub(super) fn validate(
    payload: &AgentDraftPayload,
    conversation_id: &str,
) -> ReliabilityResult<()> {
    let Some(draft) = &payload.pending_model_change else {
        return Ok(());
    };
    let command = draft
        .command
        .as_ref()
        .ok_or_else(|| ReliabilityError::invalid("model draft requires its original command"))?;
    let bound = crate::runtime::command_ledger::entry::agent_command_scope(command)
        .map_err(|_| ReliabilityError::invalid("invalid original model command"))?;
    let Some(agent_command::Request::Conversation(change)) = &command.request else {
        return Err(ReliabilityError::invalid(
            "model draft requires a Conversation command",
        ));
    };
    let Some(conversation_command::Request::Update(request)) = &change.request else {
        return Err(ReliabilityError::invalid(
            "model draft requires an update command",
        ));
    };
    if bound != conversation_id
        || request.provider_id.is_none()
        || request.model_name.is_none()
        || draft.authored_revision == 0
        || draft.authored_revision > payload.revision
    {
        return Err(ReliabilityError::invalid(
            "model draft changes its original identity",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::reliability_proto::peers_touch::model::{
        agent::v1::{AgentCommand, ConversationCommand, UpdateConversationRequest},
        mobile::v1::AgentModelChangeDraft,
    };

    fn draft() -> AgentDraftPayload {
        AgentDraftPayload {
            revision: 9,
            pending_model_change: Some(AgentModelChangeDraft {
                authored_revision: 8,
                command: Some(AgentCommand {
                    command_id: "model-change-1".into(),
                    request: Some(agent_command::Request::Conversation(ConversationCommand {
                        idempotency_key: "model-change-1".into(),
                        request: Some(conversation_command::Request::Update(
                            UpdateConversationRequest {
                                conversation_id: "conversation-1".into(),
                                expected_version: 3,
                                provider_id: Some("".into()),
                                model_name: Some("".into()),
                                ..Default::default()
                            },
                        )),
                    })),
                }),
            }),
            ..Default::default()
        }
    }

    #[test]
    fn model_draft_retains_explicit_inheritance_and_refuses_foreign_scope_or_revision() {
        let original = draft();
        assert!(validate(&original, "conversation-1").is_ok());
        assert!(validate(&original, "conversation-2").is_err());
        for revision in [0, 10] {
            let mut changed = original.clone();
            changed
                .pending_model_change
                .as_mut()
                .unwrap()
                .authored_revision = revision;
            assert!(validate(&changed, "conversation-1").is_err());
        }
        let mut changed = original;
        let command = changed
            .pending_model_change
            .as_mut()
            .unwrap()
            .command
            .as_mut()
            .unwrap();
        command.command_id = "replacement".into();
        assert!(validate(&changed, "conversation-1").is_err());
    }
}
