use prost::Message;
use reqwest::Method;
use serde::Deserialize;

use crate::application::station_runtime::client::StationClient;
use crate::error::{AppResult, ErrorCode};
use crate::model::agent;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodedConversationPlacementRequest {
    pub request_bytes: Vec<u8>,
}

/// Fixed original Conversation owner; callers cannot route another mutation.
pub fn agent_conversation_placement(
    station: &StationClient,
    input: EncodedConversationPlacementRequest,
    token: &str,
) -> AppResult<Vec<u8>> {
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let request = match agent::ConversationCommand::decode(input.request_bytes.as_slice()) {
        Ok(request) if !request.idempotency_key.trim().is_empty()
            && matches!(request.request, Some(agent::conversation_command::Request::Pin(_))
                | Some(agent::conversation_command::Request::Reorder(_))) => request,
        _ => return AppResult::fail(ErrorCode::InvalidArgument, "invalid conversation placement", None),
    };
    match station.request_proto::<agent::ConversationCommand, agent::ConversationCommandReceipt>(
        Method::POST, "/sub-agent/agent/conversation/command", token, None, Some(&request),
    ) {
        Ok(receipt) => AppResult::success(receipt.encode_to_vec()),
        Err(error) => error.into_app_result("Failed to save conversation placement"),
    }
}
