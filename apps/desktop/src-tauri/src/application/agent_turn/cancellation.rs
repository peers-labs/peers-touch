use crate::application::station_runtime::client::StationClient;
use crate::error::{AppResult, ErrorCode};
use crate::model::agent;
use prost::Message;
use reqwest::Method;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodedCancelTurnRequest {
    pub request_bytes: Vec<u8>,
}

pub fn cancel_agent_turn(
    station: &StationClient,
    request: &agent::CancelTurnRequest,
    token: &str,
) -> AppResult<Vec<u8>> {
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    if request.turn_id.trim().is_empty() || request.expected_attempt.as_ref().is_some_and(|scope| {
        scope.conversation_id.trim().is_empty() || scope.attempt_id.trim().is_empty()
    }) {
        return AppResult::fail(ErrorCode::InvalidArgument, "original cancellation scope is required", None);
    }
    match station.request_proto::<_, agent::CancelTurnResponse>(
        Method::POST, "/sub-agent/agent/turn/cancel", token, None, Some(request),
    ) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("agent.turnCancelFailed"),
    }
}

pub fn cancel_agent_turn_command(
    station: &StationClient,
    input: EncodedCancelTurnRequest,
    token: &str,
    before_request: impl FnOnce(&agent::CancelTurnRequest),
) -> AppResult<Vec<u8>> {
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let request = match agent::CancelTurnRequest::decode(input.request_bytes.as_slice()) {
        Ok(request) => request,
        Err(_) => return AppResult::fail(ErrorCode::InvalidArgument, "invalid cancellation request", None),
    };
    if request.turn_id.trim().is_empty() || request.expected_attempt.as_ref().is_some_and(|scope| {
        scope.conversation_id.trim().is_empty() || scope.attempt_id.trim().is_empty()
    }) {
        return AppResult::fail(ErrorCode::InvalidArgument, "original cancellation scope is required", None);
    }
    before_request(&request);
    cancel_agent_turn(station, &request, token)
}
