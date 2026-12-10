//! A bounded consumer of the original OSS upload, owned file list and reader.
//! Uncertain uploads are only read back; this module has no upload retry loop.
use prost::Message;
use reqwest::{
    multipart::{Form, Part},
    Method,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

use super::agent::wire;
use super::{
    authenticated_client, authenticated_request, fixed_url, json_request,
    response_projection_bounded, REQUEST_TIMEOUT,
};
use crate::error::{MobileError, MobileResult};
use crate::platform::media_picker::AgentStagedFile;
use crate::runtime::oauth::session::AuthenticatedNativeSession;

const LIMIT: usize = 10 * 1024 * 1024;
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MaterialResult {
    state: &'static str,
    error_key: &'static str,
    attachment_bytes: Vec<u8>,
}
impl MaterialResult {
    fn pending() -> Self {
        Self {
            state: "unknown",
            error_key: "mobile.agent.materialUnknown",
            attachment_bytes: vec![],
        }
    }
    pub(crate) fn failed(error_key: &'static str) -> Self {
        Self {
            state: "failed",
            error_key,
            attachment_bytes: vec![],
        }
    }
}
#[derive(Deserialize)]
struct FileRecord {
    key: String,
    name: String,
    size: u64,
    mime: String,
    sha256: String,
    owner_ptid: String,
    visibility: String,
    expires_at: Option<String>,
    deleted_at: Option<String>,
}
#[derive(Deserialize)]
struct Files {
    files: Vec<FileRecord>,
    total: u64,
}

fn upload_name(file: &AgentStagedFile, handle: &str) -> String {
    let extension = match file.mime_type.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "application/pdf" => "pdf",
        _ => "txt",
    };
    let stem = std::path::Path::new(&file.filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Material");
    format!("{stem}-{handle}.{extension}")
}
fn matches_file(file: &AgentStagedFile, row: &FileRecord, actor: &str) -> bool {
    row.owner_ptid == actor
        && row.visibility == "private"
        && row.deleted_at.is_none()
        && row.size == file.size
        && row.sha256.trim_start_matches("sha256:") == file.sha256
        && row.mime.split(';').next().unwrap_or("").trim() == file.mime_type
}

pub(crate) async fn transfer(
    session: &AuthenticatedNativeSession,
    station_actor: &str,
    conversation: &str,
    handle: &str,
    file: AgentStagedFile,
    upload: bool,
) -> MobileResult<MaterialResult> {
    let client = authenticated_client(REQUEST_TIMEOUT, "agent_material")?;
    // The original Conversation authorizes the target; a client label is not authority.
    let response = json_request(
        &client,
        session,
        Method::POST,
        "/sub-agent/agent/conversation/get",
        serde_json::to_vec(&serde_json::json!({"conversation_id": conversation})).unwrap(),
    )?
    .send()
    .await
    .map_err(|_| MobileError::station_transport("mobile.agent.materialUnknown"))?;
    let response = response_projection_bounded("agent_material", response, 1024 * 1024).await?;
    if !(200..300).contains(&response.status) {
        return Err(MobileError::invalid_input(
            "mobile.agent.conversationReadOnly",
        ));
    }
    let json: serde_json::Value = serde_json::from_slice(&response.body_bytes)
        .map_err(|_| MobileError::station_transport("mobile.agent.invalidResponse"))?;
    let data = json.get("data").unwrap_or(&json);
    let value = data.get("conversation").unwrap_or(data);
    let owner = value
        .get("actor_ptid")
        .or_else(|| value.get("ptid"))
        .and_then(|v| v.as_str());
    if value.get("conversation_id").and_then(|v| v.as_str()) != Some(conversation)
        || owner != Some(station_actor)
    {
        return Err(MobileError::invalid_input(
            "mobile.agent.conversationReadOnly",
        ));
    }
    if upload {
        if value.get("status").and_then(|v| v.as_str()) != Some("active") {
            return Err(MobileError::invalid_input(
                "mobile.agent.conversationReadOnly",
            ));
        }
        let part = Part::file(&file.path)
            .await
            .map_err(|_| MobileError::invalid_input("mobile.agent.materialMissing"))?
            .file_name(upload_name(&file, handle))
            .mime_str(&file.mime_type)
            .map_err(|_| MobileError::invalid_input("mobile.agent.materialUnsupported"))?;
        let form = Form::new()
            .text("bucket", "personal")
            .text("visibility", "private")
            .part("file", part);
        let sent = authenticated_request(
            &client,
            session,
            Method::POST,
            fixed_url(session, "/sub-oss/upload")?,
        )
        .multipart(form)
        .send()
        .await;
        let response = match sent {
            Ok(response) => response,
            Err(_) => return Ok(MaterialResult::pending()),
        };
        let status = response.status().as_u16();
        if (400..500).contains(&status) && status != 408 && status != 429 {
            return Ok(MaterialResult {
                state: "failed",
                error_key: "mobile.agent.materialRejected",
                attachment_bytes: vec![],
            });
        }
        if !(200..300).contains(&status) {
            return Ok(MaterialResult::pending());
        }
        // Even a successful response is verified through the original owner below.
    }
    let mut candidate = None;
    for page in 1..=10_u64 {
        let mut url = fixed_url(session, "/sub-oss/my-files")?;
        url.query_pairs_mut()
            .append_pair("bucket", "personal")
            .append_pair("visibility", "private")
            .append_pair("page_size", "200")
            .append_pair("page", &page.to_string());
        let sent = authenticated_request(&client, session, Method::GET, url)
            .send()
            .await;
        let response = match sent {
            Ok(value) => value,
            Err(_) => return Ok(MaterialResult::pending()),
        };
        let response = response_projection_bounded("agent_material", response, 1024 * 1024).await?;
        if !(200..300).contains(&response.status) {
            return Ok(MaterialResult::pending());
        }
        let files: Files = serde_json::from_slice(&response.body_bytes)
            .map_err(|_| MobileError::station_transport("mobile.agent.invalidResponse"))?;
        let total = files.total;
        for row in files.files {
            // Existing CAS content may retain its earlier filename. Same authorized
            // bytes are usable; adopting that object does not repeat the upload.
            if matches_file(&file, &row, station_actor) {
                candidate = Some(row);
                break;
            }
        }
        if candidate.is_some() || total <= page * 200 {
            break;
        }
    }
    let Some(row) = candidate else {
        return Ok(MaterialResult::pending());
    };
    let mut url = fixed_url(session, "/sub-oss/file")?;
    url.query_pairs_mut().append_pair("key", &row.key);
    let response = authenticated_request(&client, session, Method::GET, url)
        .header("If-Match", format!("\"{}\"", file.sha256))
        .send()
        .await
        .map_err(|_| MobileError::station_transport("mobile.agent.materialUnknown"))?;
    let response = response_projection_bounded("agent_material", response, LIMIT).await?;
    if !(200..300).contains(&response.status)
        || response.body_bytes.len() as u64 != file.size
        || format!("{:x}", Sha256::digest(&response.body_bytes)) != file.sha256
    {
        return Ok(MaterialResult::pending());
    }
    // Stable expiry follows the selected handle, never extends on a readback.
    let picked_ms = ulid::Ulid::from_string(handle)
        .map_err(|_| MobileError::invalid_input("material handle"))?
        .timestamp_ms();
    let mut expires = prost_types::Timestamp {
        seconds: (picked_ms / 1000) as i64 + 24 * 60 * 60,
        nanos: 0,
    };
    if let Some(value) = row.expires_at {
        let actual = value
            .parse::<prost_types::Timestamp>()
            .map_err(|_| MobileError::invalid_input("material expiry"))?;
        if (actual.seconds, actual.nanos) < (expires.seconds, expires.nanos) {
            expires = actual;
        }
    }
    if expires.seconds
        <= SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64
    {
        return Ok(MaterialResult {
            state: "failed",
            error_key: "mobile.agent.materialExpired",
            attachment_bytes: vec![],
        });
    }
    let reference = wire::AgentAttachmentRef {
        attachment_id: handle.to_string(),
        object_ref: format!("oss:{}", row.key),
        mime_type: file.mime_type,
        size_bytes: file.size,
        checksum: format!("sha256:{}", file.sha256),
        filename: row.name,
        authorization_scope: format!("conversation:{conversation}"),
        expires_at: Some(expires),
        ..Default::default()
    };
    Ok(MaterialResult {
        state: "ready",
        error_key: "",
        attachment_bytes: reference.encode_to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn readback_requires_original_owner_integrity_and_private_live_object() {
        let file = AgentStagedFile {
            path: "/not/exposed".into(),
            filename: "Report.pdf".into(),
            mime_type: "application/pdf".into(),
            size: 42,
            sha256: "a".repeat(64),
        };
        let mut row = FileRecord {
            key: "original".into(),
            name: "Report.pdf".into(),
            size: 42,
            mime: "application/pdf".into(),
            sha256: "a".repeat(64),
            owner_ptid: "ptid:alice".into(),
            visibility: "private".into(),
            expires_at: None,
            deleted_at: None,
        };
        assert!(matches_file(&file, &row, "ptid:alice"));
        assert!(!matches_file(&file, &row, "ptid:bob"));
        row.visibility = "public".into();
        assert!(!matches_file(&file, &row, "ptid:alice"));
        row.visibility = "private".into();
        row.size = 43;
        assert!(!matches_file(&file, &row, "ptid:alice"));
        assert!(upload_name(&file, "original-handle").ends_with("-original-handle.pdf"));
    }
}
