// Native disk-cache resolution for remote profile images (avatars/covers).
//
// The command returns a local file path for a stable image identity: a cache
// hit is served from disk with no network; a miss is downloaded (Station OSS
// through the authenticated transport, external HTTP(S) directly), atomically
// stored, and then returned. The WebView renders the path via convertFileSrc.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::error::{MobileError, MobileResult};
use crate::platform::avatar_cache;
use crate::platform::secure_storage::SecureStorage;
use crate::runtime::station_transport;

const MAX_EXTERNAL_IMAGE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarResolveInput {
    /// Remote display URL or relative `/sub-oss/file?key=...` reference.
    pub identity: String,
    pub station_peer_id: Option<String>,
    pub actor_ptid: Option<String>,
    pub session_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarResolveOutput {
    pub file_name: String,
    pub url: String,
    pub cached: bool,
}

#[tauri::command]
pub async fn avatar_resolve_local<R: tauri::Runtime>(
    app: AppHandle<R>,
    storage: State<'_, SecureStorage>,
    input: AvatarResolveInput,
) -> MobileResult<AvatarResolveOutput> {
    let identity = avatar_cache::canonical_identity(&input.identity)?;
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| MobileError::coded("mobile.avatar.storageUnavailable", error.to_string()))?
        .join("files")
        .join("avatars");

    if let Some(path) = avatar_cache::lookup(&directory, &identity) {
        let file_name = file_name_from_path(&path);
        return Ok(AvatarResolveOutput {
            url: avatar_cache::cache_url(&file_name),
            file_name,
            cached: true,
        });
    }

    let bytes = download(&identity, &input, &storage).await?;
    let path = avatar_cache::store_bytes(&directory, &identity, &bytes)?;
    let file_name = file_name_from_path(&path);
    Ok(AvatarResolveOutput {
        url: avatar_cache::cache_url(&file_name),
        file_name,
        cached: false,
    })
}

fn file_name_from_path(path: &std::path::Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_string()
}

async fn download(
    identity: &str,
    input: &AvatarResolveInput,
    storage: &SecureStorage,
) -> MobileResult<Vec<u8>> {
    if identity.starts_with("/sub-oss/") {
        let key = query_value(identity, "key")
            .ok_or_else(|| MobileError::invalid_input("mobile.avatar.missingOssKey"))?;
        let station_peer_id = required_field(input.station_peer_id.as_deref(), "stationPeerId")?;
        let actor_ptid = required_field(input.actor_ptid.as_deref(), "actorPtid")?;
        let session_id = required_field(input.session_id.as_deref(), "sessionId")?;
        return station_transport::fetch_oss_resource_bytes(
            storage,
            station_peer_id,
            actor_ptid,
            session_id,
            &key,
        )
        .await;
    }

    if identity.starts_with("http://") || identity.starts_with("https://") {
        return download_external(identity).await;
    }

    Err(MobileError::unsupported(
        "mobile.avatar.unsupportedIdentity",
    ))
}

async fn download_external(url: &str) -> MobileResult<Vec<u8>> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| MobileError::station_transport(format!("avatar client: {error}")))?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| MobileError::station_transport(format!("avatar fetch: {error}")))?;
    if !response.status().is_success() {
        return Err(MobileError::station_transport(format!(
            "avatar fetch status {}",
            response.status()
        )));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| MobileError::station_transport(format!("avatar body: {error}")))?;
    if bytes.len() > MAX_EXTERNAL_IMAGE_BYTES {
        return Err(MobileError::station_transport("mobile.avatar.tooLarge"));
    }
    Ok(bytes.to_vec())
}

fn query_value(identity: &str, wanted: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(&format!("http://avatar-cache.local{identity}")).ok()?;
    parsed
        .query_pairs()
        .find(|(key, _)| key == wanted)
        .map(|(_, value)| value.into_owned())
}

fn required_field<'a>(value: Option<&'a str>, name: &str) -> MobileResult<&'a str> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| MobileError::invalid_input(format!("mobile.avatar.missingSession:{name}")))
}
