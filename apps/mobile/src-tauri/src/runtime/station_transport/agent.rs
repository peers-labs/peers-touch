use prost::Message;
use reqwest::{Client, Method, RequestBuilder};
use serde::Deserialize;
use serde_json::json;

use super::{
    authenticated_request_with_accept, fixed_url, transport_error,
    MAX_JSON_REQUEST_BYTES,
};
use crate::error::MobileResult;
use crate::runtime::oauth::session::AuthenticatedNativeSession;

pub(super) use crate::runtime::reliability_proto::peers_touch::model::agent::v1 as wire;

/// An operation names an original resource contract, never a caller URL.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum AgentOperation {
    BrowserSession,
    TerminalSession,
    SandboxTerminalRead,
    EnsurePersonalAssistant,
    List,
    Get,
    DeletePreview,
    Update,
    ConversationList,
    ConversationGet,
    SearchHistory,
    ResolveSearchHit,
    Messages,
    ExecuteTurn,
    SubmitTurn,
    QueueList,
    QueueEdit,
    QueueCancel,
    QueueControl,
    ResolveAdmission,
    Models,
    RuntimeDefault,
    CancelTurn,
    TurnDiagnostics,
    TaskArtifacts,
    ArtifactVersions,
    TurnArtifacts,
    ScheduledJobs,
    ScheduledJob,
    ScheduledJobRuns,
}

impl AgentOperation {
    pub(super) fn request(
        self,
        client: &Client,
        session: &AuthenticatedNativeSession,
        bytes: Vec<u8>,
    ) -> MobileResult<RequestBuilder> {
        // Generated protobuf requests with no set fields encode to zero bytes.
        // Decode the original contract below; the transport only bounds size.
        if bytes.len() > MAX_JSON_REQUEST_BYTES {
            return Err(transport_error("agent", "body_size_invalid"));
        }
        if matches!(self, Self::RuntimeDefault) {
            canonical::<wire::GetRuntimeDefaultRequest>(&bytes)?;
            return Ok(authenticated_request_with_accept(
                client,
                session,
                Method::GET,
                fixed_url(session, "/sub-agent/agent/provider/runtime-default")?,
                "application/protobuf",
            ));
        }
        // Original Conversation reads retain JSON contracts; all Conversation
        // mutations belong to the durable command ledger.
        if let Some((path, body)) = self.raw_request(&bytes)? {
            return super::json_request(
                client,
                session,
                Method::POST,
                &format!("/sub-agent{path}"),
                body,
            );
        }
        let (path, body) = match self {
            Self::BrowserSession => {
                let value = decode::<wire::ListBrowserSessionsRequest>(&bytes)?;
                exact_session_read(&value.conversation_id, &value.session_id)?;
                ("/agent/browser-session/list", value.encode_to_vec())
            }
            Self::TerminalSession => {
                let value = decode::<wire::ListTerminalSessionsRequest>(&bytes)?;
                exact_session_read(&value.conversation_id, &value.session_id)?;
                ("/agent/terminal-session/list", value.encode_to_vec())
            }
            Self::SandboxTerminalRead => {
                let value = decode::<wire::SandboxPtyReadRequest>(&bytes)?;
                exact_session_read(&value.conversation_id, &value.session_id)?;
                if value.max_bytes == 0 || value.max_bytes > 64 * 1024 {
                    return Err(transport_error("agent", "terminal_read_bound"));
                }
                ("/agent/sandbox-pty/read", value.encode_to_vec())
            }
            Self::ScheduledJobs => (
                "/agent/scheduled-job/list",
                canonical::<wire::ListScheduledJobsRequest>(&bytes)?,
            ),
            Self::ScheduledJob => (
                "/agent/scheduled-job/get",
                canonical::<wire::GetScheduledJobRequest>(&bytes)?,
            ),
            Self::ScheduledJobRuns => (
                "/agent/scheduled-job/runs/list",
                canonical::<wire::ListScheduledJobRunsRequest>(&bytes)?,
            ),
            Self::SearchHistory => (
                "/agent/conversation/search",
                canonical::<wire::SearchAgentHistoryRequest>(&bytes)?,
            ),
            Self::ResolveSearchHit => (
                "/agent/conversation/search/resolve",
                canonical::<wire::ResolveAgentSearchHitRequest>(&bytes)?,
            ),
            Self::TaskArtifacts => (
                "/agent/task/artifact/list",
                canonical::<wire::ListTaskArtifactsRequest>(&bytes)?,
            ),
            Self::ArtifactVersions => (
                "/agent/task/artifact/versions",
                canonical::<wire::ListArtifactVersionsRequest>(&bytes)?,
            ),
            Self::TurnArtifacts => (
                "/agent/turn/artifact/list",
                canonical::<wire::ListTurnArtifactsRequest>(&bytes)?,
            ),
            Self::EnsurePersonalAssistant => (
                "/agent/personal-assistant/ensure",
                canonical::<wire::EnsurePersonalAssistantRequest>(&bytes)?,
            ),
            Self::List => ("/agent/list", canonical::<wire::ListAgentsRequest>(&bytes)?),
            Self::Get => ("/agent/get", canonical::<wire::GetAgentRequest>(&bytes)?),
            Self::DeletePreview => (
                "/agent/delete/preview",
                canonical::<wire::PreviewAgentDeletionRequest>(&bytes)?,
            ),
            Self::Update => (
                "/agent/update",
                canonical::<wire::UpdateAgentRequest>(&bytes)?,
            ),
            Self::ExecuteTurn => (
                "/agent/turn/execute",
                canonical::<wire::ExecuteTurnRequest>(&bytes)?,
            ),
            Self::SubmitTurn => (
                "/agent/turn/submit-execute",
                canonical::<wire::ExecuteTurnRequest>(&bytes)?,
            ),
            Self::QueueList => (
                "/agent/turn/queue/list",
                canonical::<wire::ListQueuedTurnsRequest>(&bytes)?,
            ),
            Self::QueueEdit => (
                "/agent/turn/queue/edit",
                canonical::<wire::EditQueuedTurnRequest>(&bytes)?,
            ),
            Self::QueueCancel => (
                "/agent/turn/queue/cancel",
                canonical::<wire::CancelQueuedTurnRequest>(&bytes)?,
            ),
            Self::QueueControl => (
                "/agent/turn/queue/control",
                canonical::<wire::ControlTurnQueueRequest>(&bytes)?,
            ),
            Self::ResolveAdmission => (
                "/agent/turn/admission/resolve",
                canonical::<wire::ResolveTurnAdmissionRequest>(&bytes)?,
            ),
            Self::Models => (
                "/agent/model/available",
                canonical::<wire::ListAvailableModelsRequest>(&bytes)?,
            ),
            Self::TurnDiagnostics => (
                "/agent/turn/diagnostics/export",
                canonical::<wire::ExportTurnDiagnosticsRequest>(&bytes)?,
            ),
            _ => return Err(transport_error("agent", "operation_invalid")),
        };
        Ok(authenticated_request_with_accept(
            client,
            session,
            Method::POST,
            fixed_url(session, &format!("/sub-agent{path}"))?,
            "application/protobuf",
        )
        .header(reqwest::header::CONTENT_TYPE, "application/protobuf")
        .body(body))
    }

    fn raw_request(&self, bytes: &[u8]) -> MobileResult<Option<(&'static str, Vec<u8>)>> {
        let (path, body) = match self {
            Self::ConversationList => {
                let value = decode::<wire::ListConversationsRequest>(bytes)?;
                (
                    "/agent/conversation/list",
                    json!({
                        "agent_id": value.agent_id, "status": match value.status {
                        1 => "active", 2 => "archived", 3 => "compressed", 4 => "deleted", _ => "",
                        }, "page": value.page, "page_size": value.page_size,
                    }),
                )
            }
            Self::ConversationGet => {
                let value = decode::<wire::GetConversationRequest>(bytes)?;
                (
                    "/agent/conversation/get",
                    json!({ "conversation_id": value.conversation_id }),
                )
            }
            Self::Messages => {
                let value = decode::<wire::ListMessagesRequest>(bytes)?;
                (
                    "/agent/conversation/messages",
                    json!({
                        "conversation_id": value.conversation_id, "after_seq": value.after_seq.unwrap_or(0),
                        "before_seq": value.before_seq.unwrap_or(0), "limit": value.limit,
                    }),
                )
            }
            Self::CancelTurn => {
                let value = decode::<wire::CancelTurnRequest>(bytes)?;
                (
                    "/agent/turn/cancel",
                    json!({ "turn_id": value.turn_id, "idempotency_key": value.idempotency_key }),
                )
            }
            _ => return Ok(None),
        };
        Ok(Some((path, super::typed_json_body(&body, "agent")?)))
    }
}

fn exact_session_read(conversation: &str, session: &str) -> MobileResult<()> {
    if conversation.trim().is_empty() || conversation.len() > 256
        || session.trim().is_empty() || session.len() > 160
    {
        return Err(transport_error("agent", "exact_tool_session_required"));
    }
    Ok(())
}

fn canonical<T: Message + Default>(bytes: &[u8]) -> MobileResult<Vec<u8>> {
    decode::<T>(bytes).map(|message| message.encode_to_vec())
}

fn decode<T: Message + Default>(bytes: &[u8]) -> MobileResult<T> {
    T::decode(bytes).map_err(|_| transport_error("agent", "invalid_protobuf"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_original_agent_requests_are_valid_protobuf_on_their_fixed_routes() {
        let client = Client::new();
        let session = crate::runtime::oauth::session::tests::capability_session(
            "https://station.example",
        );
        for (operation, path, method) in [
            (AgentOperation::EnsurePersonalAssistant, "/agent/personal-assistant/ensure", Method::POST),
            (AgentOperation::Models, "/agent/model/available", Method::POST),
            (AgentOperation::RuntimeDefault, "/agent/provider/runtime-default", Method::GET),
        ] {
            let request = operation.request(&client, &session, Vec::new())
                .expect("An empty generated request is valid protobuf")
                .build().unwrap();
            assert_eq!(request.method(), method);
            assert_eq!(request.url().path(), format!("/sub-agent{path}"));
            assert_eq!(request.headers()[reqwest::header::ACCEPT], "application/protobuf");
            if method == Method::POST {
                assert_eq!(request.headers()[reqwest::header::CONTENT_TYPE], "application/protobuf");
                assert_eq!(request.body().and_then(reqwest::Body::as_bytes), Some(&[][..]));
            }
        }
    }

    #[test]
    fn protobuf_agent_requests_still_reject_malformed_and_oversized_bodies() {
        let client = Client::new();
        let session = crate::runtime::oauth::session::tests::capability_session(
            "https://station.example",
        );
        assert!(AgentOperation::Models.request(&client, &session, vec![0xff]).is_err());
        assert!(AgentOperation::Models.request(
            &client, &session, vec![0; MAX_JSON_REQUEST_BYTES + 1],
        ).is_err());
    }

    #[test]
    fn mobile_tool_view_requires_an_exact_session_and_cannot_name_writes_or_urls() {
        assert!(exact_session_read("conversation", "original").is_ok());
        assert!(exact_session_read("", "original").is_err());
        assert!(exact_session_read("conversation", "").is_err());
        assert!(exact_session_read("conversation", &"x".repeat(161)).is_err());
        for operation in ["browser_session", "terminal_session", "sandbox_terminal_read"] {
            assert!(serde_json::from_value::<AgentOperation>(json!(operation)).is_ok());
        }
        for operation in ["sandbox_terminal_write", "sandbox_terminal_signal", "browser_takeover", "shell", "https://example.org"] {
            assert!(serde_json::from_value::<AgentOperation>(json!(operation)).is_err());
        }
    }

    #[test]
    fn original_terminal_read_keeps_the_exact_uint64_cursor_and_conversation() {
        let input = wire::SandboxPtyReadRequest {
            session_id: "original".into(), conversation_id: "conversation".into(),
            cursor: 9_007_199_254_740_993, max_bytes: 16 * 1024,
        };
        let bytes = canonical::<wire::SandboxPtyReadRequest>(&input.encode_to_vec()).unwrap();
        let decoded = decode::<wire::SandboxPtyReadRequest>(&bytes).unwrap();
        assert_eq!(decoded.cursor, input.cursor);
        assert_eq!(decoded.conversation_id, "conversation");
    }
}
