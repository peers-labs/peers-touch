use prost::Message;
use reqwest::Method;
use serde::Deserialize;

use crate::application::station_runtime::client::StationClient;
use crate::error::AppResult;
use crate::model::agent;

const GRANT_LIST_PATH: &str = "/sub-agent/agent/tool/grant/list";
const GRANT_REVOKE_PATH: &str = "/sub-agent/agent/tool/grant/revoke";

/// JSON/Tauri input for listing remembered grants. The device id is normally
/// supplied by the station client's authenticated device header; an explicit
/// value is accepted for parity with the proto contract.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolGrantListInput {
    #[serde(default, alias = "device_id")]
    pub device_id: Option<String>,
    #[serde(default, alias = "conversation_id")]
    pub conversation_id: Option<String>,
    #[serde(default, alias = "active_only")]
    pub active_only: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolGrantRevokeInput {
    #[serde(alias = "grant_id")]
    pub grant_id: String,
}

pub fn list_tool_grants(
    station_client: &StationClient,
    input: ToolGrantListInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let device_id = input
        .device_id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| station_client.device_id())
        .unwrap_or_default();
    let request = agent::ListToolGrantsRequest {
        device_id,
        conversation_id: input.conversation_id.unwrap_or_default(),
        active_only: input.active_only,
    };
    request_proto::<agent::ListToolGrantsRequest, agent::ListToolGrantsResponse>(
        station_client,
        GRANT_LIST_PATH,
        &request,
        token,
        "agent.toolGrantListFailed",
    )
}

pub fn revoke_tool_grant(
    station_client: &StationClient,
    input: ToolGrantRevokeInput,
    token: &str,
) -> AppResult<Vec<u8>> {
    let request = agent::RevokeToolGrantRequest {
        grant_id: input.grant_id.trim().to_string(),
    };
    request_proto::<agent::RevokeToolGrantRequest, agent::RevokeToolGrantResponse>(
        station_client,
        GRANT_REVOKE_PATH,
        &request,
        token,
        "agent.toolGrantRevokeFailed",
    )
}

fn request_proto<Req, Resp>(
    station_client: &StationClient,
    path: &str,
    body: &Req,
    token: &str,
    error_context: &str,
) -> AppResult<Vec<u8>>
where
    Req: Message,
    Resp: Message + Default,
{
    match station_client.request_proto::<Req, Resp>(Method::POST, path, token, None, Some(body)) {
        Ok(response) => AppResult::success(response.encode_to_vec()),
        Err(error) => error.into_app_result(error_context),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_input_accepts_camel_and_snake_case() {
        let camel: ToolGrantListInput = serde_json::from_value(serde_json::json!({
            "deviceId": "device-1",
            "conversationId": "conv-1",
            "activeOnly": true
        }))
        .expect("camelCase input should deserialize");
        assert_eq!(camel.device_id.as_deref(), Some("device-1"));
        assert_eq!(camel.conversation_id.as_deref(), Some("conv-1"));
        assert!(camel.active_only);

        let snake: ToolGrantListInput = serde_json::from_value(serde_json::json!({
            "device_id": "device-2",
            "conversation_id": "conv-2",
            "active_only": false
        }))
        .expect("snake_case input should deserialize");
        assert_eq!(snake.device_id.as_deref(), Some("device-2"));
        assert!(!snake.active_only);
    }

    #[test]
    fn revoke_input_requires_grant_id() {
        let input: ToolGrantRevokeInput =
            serde_json::from_value(serde_json::json!({ "grantId": "grant-1" }))
                .expect("camelCase grant id should deserialize");
        assert_eq!(input.grant_id, "grant-1");
    }
}
