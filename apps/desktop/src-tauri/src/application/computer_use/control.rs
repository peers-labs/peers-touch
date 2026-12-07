//! The same local retirement and Station cancellation owner for every view.
use crate::{application::computer_use, contracts::StubPayload, error::{AppResult, ErrorCode}, state::AppState};
use std::sync::Arc;

pub(crate) fn stop_request(
    state: &Arc<AppState>, ptid: &str, session_ref: &str, token: &str,
) -> AppResult<StubPayload> {
    let local = match computer_use::stop_session(ptid, session_ref) {
        Ok(snapshot) => snapshot,
        Err(error) => return AppResult::fail(ErrorCode::Conflict, error, None),
    };
    let cancellation = crate::application::agent_turn::cancel_agent_turn(
        state.station.client(), &local.turn_id, token,
    );
    let response = cancellation.data.as_ref()
        .and_then(|data| serde_json::from_str::<serde_json::Value>(&data.status).ok());
    let confirmed = cancellation.ok && response.as_ref()
        .is_some_and(|response| cancellation_confirmed(response, &local.turn_id));
    AppResult::success(StubPayload {
        command: "agent_computer_use_stop".into(),
        status: serde_json::json!({
            "local": local,
            "station": { "confirmed": confirmed, "error": cancellation.error, "response": cancellation.data },
        }).to_string(),
    })
}

fn cancellation_confirmed(response: &serde_json::Value, turn_id: &str) -> bool {
    response.get("ok").and_then(serde_json::Value::as_bool) == Some(true)
        && response.get("turn_id").and_then(serde_json::Value::as_str) == Some(turn_id)
        && response.get("status").and_then(serde_json::Value::as_str).is_some_and(|status| !status.is_empty())
}

#[cfg(test)]
mod tests {
    use super::cancellation_confirmed;
    use serde_json::json;

    #[test]
    fn stop_requires_original_turn_confirmation_from_station() {
        for response in [
            json!(null), json!({}), json!({"ok":true}),
            json!({"ok":true,"turn_id":"another","status":"cancelled"}),
            json!({"ok":false,"turn_id":"turn","status":"cancelled"}),
        ] {
            assert!(!cancellation_confirmed(&response, "turn"));
        }
        assert!(cancellation_confirmed(&json!({"ok":true,"turn_id":"turn","status":"cancelled"}), "turn"));
    }
}
