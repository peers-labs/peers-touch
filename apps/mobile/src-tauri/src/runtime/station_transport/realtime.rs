use reqwest::{Method, Response};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager, Runtime};

use super::{
    authenticated_client, authenticated_request, clean_id, clean_optional, fixed_url,
    request_error, transport_error, REALTIME_TIMEOUT,
};
use crate::error::MobileResult;
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::oauth::session::{authenticated_native_session, AuthenticatedNativeSession};

/// Four bounded purposes. Directory rows never own individual connections.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Purpose {
    Social,
    AgentEvents,
    AgentDirectory,
    AgentTurn,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "purpose", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Subscription {
    Social {
        resume_cursor: String,
    },
    AgentEvents {
        agent_id: String,
        task_id: Option<String>,
        after_event_seq: String,
    },
    AgentDirectory {},
    AgentTurn {
        conversation_id: String,
        turn_id: String,
        attempt_id: String,
        after_sequence: String,
        replay_only: bool,
    },
}

impl Subscription {
    pub(super) fn purpose(&self) -> Purpose {
        match self {
            Self::Social { .. } => Purpose::Social,
            Self::AgentEvents { .. } => Purpose::AgentEvents,
            Self::AgentDirectory { .. } => Purpose::AgentDirectory,
            Self::AgentTurn { .. } => Purpose::AgentTurn,
        }
    }
}

pub(super) async fn open(
    session: &AuthenticatedNativeSession,
    subscription: Subscription,
) -> MobileResult<Response> {
    let client = authenticated_client(REALTIME_TIMEOUT, "realtime_stream")?;
    let request = match subscription {
        Subscription::Social { resume_cursor } => {
            let mut request = authenticated_request(
                &client,
                session,
                Method::GET,
                fixed_url(session, "/events/stream")?,
            );
            if let Some(cursor) = clean_optional(resume_cursor, 1024, "resume_cursor")? {
                request = request.header("Last-Event-ID", cursor);
            }
            request
        }
        Subscription::AgentDirectory {} => authenticated_request(
            &client,
            session,
            Method::POST,
            fixed_url(session, "/sub-agent/agent/events/subscribe")?,
        )
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(super::typed_json_body(&json!({ "directory": true }), "realtime_stream")?),
        Subscription::AgentEvents {
            agent_id,
            task_id,
            after_event_seq,
        } => {
            let body = json!({
                "agent_id": clean_id(agent_id, "agent_id")?,
                "task_id": clean_optional(task_id.unwrap_or_default(), 2048, "task_id")?,
                "after_event_seq": sequence(after_event_seq)?,
            });
            authenticated_request(
                &client,
                session,
                Method::POST,
                fixed_url(session, "/sub-agent/agent/events/subscribe")?,
            )
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(super::typed_json_body(&body, "realtime_stream")?)
        }
        Subscription::AgentTurn {
            conversation_id,
            turn_id,
            attempt_id,
            after_sequence,
            replay_only,
        } => {
            let sequence = after_sequence
                .parse::<u64>()
                .map_err(|_| transport_error("realtime_stream", "sequence_invalid"))?;
            let body = json!({
                "conversation_id": clean_id(conversation_id, "conversation_id")?,
                "turn_id": clean_id(turn_id, "turn_id")?,
                "attempt_id": clean_optional(attempt_id, 2048, "attempt_id")?.unwrap_or_default(),
                "after_sequence": sequence.to_string(),
                "replay_only": replay_only,
            });
            authenticated_request(
                &client,
                session,
                Method::POST,
                fixed_url(session, "/sub-agent/agent/conversation/events")?,
            )
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(super::typed_json_body(&body, "realtime_stream")?)
        }
    }
    .header(reqwest::header::ACCEPT, "text/event-stream");
    let response = request
        .send()
        .await
        .map_err(|error| request_error("realtime_stream", &error))?;
    if !response.status().is_success() {
        return Err(transport_error(
            "realtime_stream",
            &format!("http_{}", response.status().as_u16()),
        ));
    }
    Ok(response)
}

fn sequence(value: String) -> MobileResult<i64> {
    value
        .parse::<i64>()
        .ok()
        .filter(|value| *value >= 0)
        .ok_or_else(|| transport_error("realtime_stream", "sequence_invalid"))
}

pub(super) fn session_is_current<R: Runtime>(
    app: &AppHandle<R>,
    session: &AuthenticatedNativeSession,
) -> bool {
    authenticated_native_session(
        &app.state::<SecureStorage>(),
        session.station_peer_id(),
        session.actor_ptid(),
        session.session_id(),
    )
    .is_ok()
}
