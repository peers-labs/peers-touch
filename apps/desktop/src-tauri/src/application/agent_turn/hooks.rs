use prost::Message;
use reqwest::Method;
use serde::Deserialize;

use crate::application::station_runtime::client::StationClient;
use crate::error::{AppResult, ErrorCode};
use crate::model::agent;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodedHookRequest {
    pub request_bytes: Vec<u8>,
}

fn forward<Req: Message + Default, Resp: Message + Default>(
    station: &StationClient,
    input: EncodedHookRequest,
    token: &str,
    path: &str,
) -> AppResult<Vec<u8>> {
    if token.trim().is_empty() {
        return AppResult::fail(ErrorCode::Unauthorized, "authentication required", None);
    }
    let request = match Req::decode(input.request_bytes.as_slice()) {
        Ok(request) => request,
        Err(_) => return AppResult::fail(ErrorCode::InvalidArgument, "Invalid Hook request.", None),
    };
    match station.request_proto::<Req, Resp>(Method::POST, path, token, None, Some(&request)) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result("Could not complete the Hook request."),
    }
}

macro_rules! hook_command {
    ($name:ident, $request:ident, $response:ident, $path:literal) => {
        pub fn $name(
            station: &StationClient,
            input: EncodedHookRequest,
            token: &str,
        ) -> AppResult<Vec<u8>> {
            forward::<agent::$request, agent::$response>(station, input, token, $path)
        }
    };
}

hook_command!(agent_hooks_list, ListAgentHooksRequest, ListAgentHooksResponse, "/sub-agent/agent/hooks/list");
hook_command!(agent_hooks_put, PutAgentHookRequest, PutAgentHookResponse, "/sub-agent/agent/hooks/put");
hook_command!(agent_hooks_delete, DeleteAgentHookRequest, DeleteAgentHookResponse, "/sub-agent/agent/hooks/delete");
hook_command!(agent_hooks_selection, SetAgentHookSelectionRequest, SetAgentHookSelectionResponse, "/sub-agent/agent/hooks/selection");
hook_command!(agent_hooks_runs, ListAgentHookRunsRequest, ListAgentHookRunsResponse, "/sub-agent/agent/hooks/runs");
