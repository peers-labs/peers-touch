use prost::Message;
use reqwest::Method;
use serde::Deserialize;

use crate::application::station_runtime::client::StationClient;
use crate::error::{AppResult, ErrorCode};
use crate::model::agent;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodedTurnDirectionRequest {
    #[serde(alias = "request_bytes")]
    pub request_bytes: Vec<u8>,
}

fn forward<Req: Message + Default, Resp: Message + Default>(
    station: &StationClient,
    input: EncodedTurnDirectionRequest,
    token: &str,
    path: &str,
) -> AppResult<Vec<u8>> {
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let request = match Req::decode(input.request_bytes.as_slice()) {
        Ok(request) => request,
        Err(_) => {
            return AppResult::fail(
                ErrorCode::InvalidArgument,
                "chat.direction.requestInvalid",
                None,
            )
        }
    };
    match station.request_proto::<Req, Resp>(Method::POST, path, token, None, Some(&request)) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("chat.direction.commandFailed"),
    }
}

pub fn agent_turn_direction_submit(
    station: &StationClient,
    input: EncodedTurnDirectionRequest,
    token: &str,
) -> AppResult<Vec<u8>> {
    forward::<agent::SubmitTurnDirectionRequest, agent::SubmitTurnDirectionResponse>(
        station, input, token, "/sub-agent/agent/turn/direction/submit",
    )
}

pub fn agent_turn_direction_list(
    station: &StationClient,
    input: EncodedTurnDirectionRequest,
    token: &str,
) -> AppResult<Vec<u8>> {
    forward::<agent::ListTurnDirectionsRequest, agent::ListTurnDirectionsResponse>(
        station, input, token, "/sub-agent/agent/turn/direction/list",
    )
}

pub fn agent_turn_direction_cancel(
    station: &StationClient,
    input: EncodedTurnDirectionRequest,
    token: &str,
) -> AppResult<Vec<u8>> {
    forward::<agent::CancelTurnDirectionRequest, agent::CancelTurnDirectionResponse>(
        station, input, token, "/sub-agent/agent/turn/direction/cancel",
    )
}
