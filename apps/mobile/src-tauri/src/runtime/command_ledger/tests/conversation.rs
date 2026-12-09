use super::*;
use crate::runtime::reliability::{agent, ExactScope};
use crate::runtime::reliability_proto::peers_touch::model::agent::v1::{
    agent_command, conversation_command, lookup_agent_command_response, AgentCommand,
    ArchiveConversationRequest, Conversation, ConversationCommand, ConversationCommandReceipt,
    ConversationDeletionTarget, CreateConversationRequest, DeleteConversationsRequest,
    PinConversationRequest, ReorderConversationsRequest, RestoreConversationRequest,
    UpdateConversationRequest,
};
use std::sync::atomic::Ordering::SeqCst;

fn requests() -> Vec<conversation_command::Request> {
    vec![
        conversation_command::Request::Create(CreateConversationRequest {
            agent_id: "original-agent".into(),
            title: "Original topic".into(),
            ..Default::default()
        }),
        conversation_command::Request::Update(UpdateConversationRequest {
            conversation_id: "original-topic".into(),
            expected_version: 3,
            title: Some("Renamed".into()),
            model_name: Some("model".into()),
            provider_id: Some("provider".into()),
            ..Default::default()
        }),
        conversation_command::Request::Archive(ArchiveConversationRequest {
            conversation_id: "original-topic".into(),
            expected_version: 3,
            permanent: false,
        }),
        conversation_command::Request::Restore(RestoreConversationRequest {
            conversation_id: "original-topic".into(),
            expected_version: 3,
        }),
        conversation_command::Request::Delete(DeleteConversationsRequest {
            targets: vec![
                ConversationDeletionTarget {
                    conversation_id: "original-topic".into(),
                    expected_version: 3,
                },
                ConversationDeletionTarget {
                    conversation_id: "second-topic".into(),
                    expected_version: 5,
                },
            ],
        }),
        conversation_command::Request::Pin(PinConversationRequest {
            conversation_id: "original-topic".into(),
            expected_version: 3,
            pinned: true,
        }),
        conversation_command::Request::Reorder(ReorderConversationsRequest {
            pinned: false,
            targets: vec![
                ConversationDeletionTarget {
                    conversation_id: "original-topic".into(),
                    expected_version: 3,
                },
                ConversationDeletionTarget {
                    conversation_id: "second-topic".into(),
                    expected_version: 5,
                },
            ],
        }),
    ]
}

#[test]
fn conversation_commands_reopen_recovers_original_receipt_without_dispatch() {
    for request in requests() {
        let directory = TestDirectory::new();
        let ledger = CommandLedger::new();
        activate(
            &ledger,
            &directory.0,
            scope(),
            trusted_key(7, "conversation-key"),
            GENERATION,
        );
        let exact = ExactScope::new("station-a", "ptid:alice").unwrap();
        let command = AgentCommand {
            command_id: "original-conversation-command".into(),
            request: Some(agent_command::Request::Conversation(ConversationCommand {
                idempotency_key: "original-conversation-command".into(),
                request: Some(request),
            })),
        };
        let probe = AgentTransportProbe {
            drop_after_commit: true,
            ..Default::default()
        };
        agent::admit(
            &ledger,
            &exact,
            GENERATION,
            &command.encode_to_vec(),
            NOW_MS,
        )
        .unwrap();
        futures_lite::future::block_on(agent::reconcile(&ledger, &probe, GENERATION, NOW_MS, true))
            .unwrap();
        assert_eq!(probe.dispatch_count.load(SeqCst), 1);
        ledger.deactivate().unwrap();
        activate(
            &ledger,
            &directory.0,
            scope(),
            trusted_key(7, "conversation-key"),
            GENERATION + 1,
        );
        probe.repaired.store(true, SeqCst);
        futures_lite::future::block_on(agent::reconcile(
            &ledger,
            &probe,
            GENERATION + 1,
            NOW_MS + 1,
            false,
        ))
        .unwrap();
        assert_eq!(probe.dispatch_count.load(SeqCst), 1);
        let checkpoints = ledger.list_projection_checkpoints().unwrap();
        assert_eq!(checkpoints.len(), 1);
        let lookup = checkpoints[0].agent_lookup.as_ref().unwrap();
        assert_eq!(lookup.command.as_ref(), Some(&command));
        assert!(matches!(
            lookup.receipt,
            Some(lookup_agent_command_response::Receipt::Conversation(_))
        ));
        let mut changed = command.clone();
        if let Some(agent_command::Request::Conversation(value)) = changed.request.as_mut() {
            value.request = Some(conversation_command::Request::Restore(
                RestoreConversationRequest {
                    conversation_id: "other-topic".into(),
                    expected_version: 10,
                },
            ));
        }
        assert!(agent::admit(
            &ledger,
            &exact,
            GENERATION + 1,
            &changed.encode_to_vec(),
            NOW_MS + 2
        )
        .is_err());
    }
}

#[test]
fn conversation_receipt_refuses_foreign_partial_duplicate_and_wrong_revision() {
    let command = ConversationCommand {
        idempotency_key: "delete-exact".into(),
        request: Some(conversation_command::Request::Delete(
            DeleteConversationsRequest {
                targets: vec![
                    ConversationDeletionTarget {
                        conversation_id: "a".into(),
                        expected_version: 3,
                    },
                    ConversationDeletionTarget {
                        conversation_id: "b".into(),
                        expected_version: 5,
                    },
                ],
            },
        )),
    };
    let row = |id: &str, version| Conversation {
        conversation_id: id.into(),
        version,
        status: "deleted".into(),
        actor_ptid: "ptid:alice".into(),
        ..Default::default()
    };
    let valid = ConversationCommandReceipt {
        conversations: vec![row("a", 4), row("b", 6)],
    };
    assert!(valid_conversation_receipt(&command, &valid, "ptid:alice"));
    for failure in ["partial", "foreign", "duplicate", "revision", "state"] {
        let mut invalid = valid.clone();
        match failure {
            "partial" => {
                invalid.conversations.pop();
            }
            "foreign" => invalid.conversations[0].actor_ptid = "ptid:bob".into(),
            "duplicate" => invalid.conversations[1] = invalid.conversations[0].clone(),
            "revision" => invalid.conversations[0].version += 1,
            "state" => invalid.conversations[0].status = "active".into(),
            _ => unreachable!(),
        }
        assert!(
            !valid_conversation_receipt(&command, &invalid, "ptid:alice"),
            "{failure}"
        );
    }
}
