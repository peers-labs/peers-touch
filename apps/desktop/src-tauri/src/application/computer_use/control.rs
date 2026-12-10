//! The same local retirement and Station cancellation owner for every view.
use crate::{application::computer_use, contracts::StubPayload, error::{AppResult, ErrorCode}, model::agent, state::AppState};
use prost::Message;
use std::sync::Arc;

pub(crate) fn stop_request(
    state: &Arc<AppState>, ptid: &str, session_ref: &str, token: &str,
) -> AppResult<StubPayload> {
    let local = match computer_use::stop_session(ptid, session_ref) {
        Ok(snapshot) => snapshot,
        Err(error) => return AppResult::fail(ErrorCode::Conflict, error, None),
    };
    let cancellation = crate::application::agent_turn::cancel_agent_turn(
        state.station.client(), &agent::CancelTurnRequest {
            turn_id: local.turn_id.clone(),
            expected_attempt: Some(agent::CancelTurnExpectedAttempt {
                conversation_id: local.conversation_id.clone(),
                attempt_id: local.attempt_id.clone(),
            }),
            ..Default::default()
        }, token,
    );
    let response = cancellation.data.as_ref()
        .and_then(|bytes| agent::CancelTurnResponse::decode(bytes.as_slice()).ok());
    let confirmed = cancellation.ok && response.as_ref()
        .is_some_and(|response| cancellation_confirmed(response, ptid, &local));
    AppResult::success(StubPayload {
        command: "agent_computer_use_stop".into(),
        status: serde_json::json!({
            "local": local,
            "station": { "confirmed": confirmed, "error": cancellation.error, "response": cancellation.data },
        }).to_string(),
    })
}

fn cancellation_confirmed(response: &agent::CancelTurnResponse, actor_ptid: &str,
    local: &computer_use::ComputerUseSnapshot,
) -> bool {
    response.disposition == agent::TurnCancellationDisposition::Cancelled as i32
        && response.cancellation_event_seq > 0
        && response.attempt_id == local.attempt_id
        && response.turn.as_ref().is_some_and(|turn| {
            turn.turn_id == local.turn_id && turn.conversation_id == local.conversation_id
                && turn.ptid == actor_ptid && turn.status == agent::AgentTurnStatus::Cancelled as i32
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_requires_original_turn_confirmation_from_station() {
        let local = computer_use::ComputerUseSnapshot {
            session_ref: "session".into(), conversation_id: "conversation".into(),
            turn_id: "turn".into(), attempt_id: "attempt".into(), state: "stopped".into(),
            app_name: String::new(), window_title: String::new(), tool_name: String::new(),
            last_admitted_tool_call_id: "call".into(), error: None,
            retirement_reason: Some("stop_requested".into()), action_outcome_unknown: true,
        };
        let original = agent::CancelTurnResponse {
            turn: Some(agent::AgentTurn {
                turn_id: local.turn_id.clone(), conversation_id: local.conversation_id.clone(),
                ptid: "actor".into(), status: agent::AgentTurnStatus::Cancelled as i32,
                ..Default::default()
            }),
            attempt_id: local.attempt_id.clone(),
            disposition: agent::TurnCancellationDisposition::Cancelled as i32,
            cancellation_event_seq: 7,
        };
        assert!(cancellation_confirmed(&original, "actor", &local));
        for disposition in [agent::TurnCancellationDisposition::Unspecified,
            agent::TurnCancellationDisposition::Unchanged,
            agent::TurnCancellationDisposition::UnknownReceiptAbandoned] {
            let mut response = original.clone();
            response.disposition = disposition as i32;
            assert!(!cancellation_confirmed(&response, "actor", &local));
        }
        for field in ["turn", "conversation", "attempt", "actor", "status", "event", "missing"] {
            let mut response = original.clone();
            match field {
                "turn" => response.turn.as_mut().unwrap().turn_id = "another".into(),
                "conversation" => response.turn.as_mut().unwrap().conversation_id = "another".into(),
                "attempt" => response.attempt_id = "another".into(),
                "actor" => response.turn.as_mut().unwrap().ptid = "another".into(),
                "status" => response.turn.as_mut().unwrap().status = agent::AgentTurnStatus::Queued as i32,
                "event" => response.cancellation_event_seq = 0,
                _ => response.turn = None,
            }
            assert!(!cancellation_confirmed(&response, "actor", &local), "{field}");
        }
        assert!(local.action_outcome_unknown);
    }
}
