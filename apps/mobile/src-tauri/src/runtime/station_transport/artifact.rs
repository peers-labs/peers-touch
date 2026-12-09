//! Exact original resource reads. No caller bytes, URL, local path or fallback.
use prost::Message;
use reqwest::Method;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::agent::wire;
use super::{
    authenticated_client, authenticated_request, authenticated_request_with_accept, fixed_url,
    response_projection_bounded, REQUEST_TIMEOUT,
};
use crate::error::{MobileError, MobileResult};
use crate::runtime::oauth::session::AuthenticatedNativeSession;

pub(crate) const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;
const DOCUMENT_LIMIT: usize = 8 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ArtifactTarget {
    pub conversation_id: String,
    pub artifact_id: String,
    /// Empty identifies an original TurnArtifact, never "latest".
    pub version_id: String,
}

pub(crate) struct OriginalArtifact {
    pub name: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// Disposable OS copies use the original bounded handoff retention policy.
pub(crate) struct StagedArtifactCopy {
    root: std::path::PathBuf,
    path: std::path::PathBuf,
    retained: bool,
}

impl StagedArtifactCopy {
    pub(crate) fn path(&self) -> &std::path::Path { &self.path }

    /// Another application can read after chooser return or a lost callback.
    pub(crate) fn retain_external_handoff(&mut self) { self.retained = true; }
}

impl Drop for StagedArtifactCopy {
    fn drop(&mut self) {
        if !self.retained {
            if let Err(error) =
                messaging_native_filesystem::file_access::AttachmentFileAccess::discard_copy(
                    &self.root, &self.path,
                )
            {
                log::warn!("artifact handoff copy cleanup failed: {error}");
            }
        }
    }
}

async fn post<Req: Message, Resp: Message + Default>(
    session: &AuthenticatedNativeSession,
    path: &str,
    request: Req,
) -> MobileResult<Resp> {
    let client = authenticated_client(REQUEST_TIMEOUT, "agent_artifact")?;
    let response = authenticated_request_with_accept(
        &client,
        session,
        Method::POST,
        fixed_url(session, path)?,
        "application/protobuf",
    )
    .header("Content-Type", "application/protobuf")
    .body(request.encode_to_vec())
    .send()
    .await
    .map_err(|_| MobileError::station_transport("mobile.agent.artifactReadFailed"))?;
    let response =
        response_projection_bounded("agent_artifact", response, OUTPUT_LIMIT + 1024 * 1024).await?;
    if !(200..300).contains(&response.status) {
        return Err(MobileError::station_transport(
            "mobile.agent.artifactUnauthorized",
        ));
    }
    Resp::decode(response.body_bytes.as_slice())
        .map_err(|_| MobileError::station_transport("mobile.agent.invalidResponse"))
}

fn verify(bytes: &[u8], size: u64, sha256: &str) -> MobileResult<()> {
    if size > OUTPUT_LIMIT as u64
        || bytes.len() as u64 != size
        || sha256.len() != 64
        || format!("{:x}", Sha256::digest(bytes)) != sha256
    {
        return Err(MobileError::station_transport(
            "mobile.agent.artifactChanged",
        ));
    }
    Ok(())
}

fn validate_name(name: &str) -> MobileResult<()> {
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
    {
        return Err(MobileError::invalid_input(
            "mobile.agent.artifactFilenameInvalid",
        ));
    }
    Ok(())
}

pub(crate) async fn read(
    session: &AuthenticatedNativeSession,
    actor: &str,
    target: &ArtifactTarget,
) -> MobileResult<OriginalArtifact> {
    if target.conversation_id.is_empty() || target.artifact_id.is_empty() {
        return Err(MobileError::invalid_input("mobile.agent.artifactMissing"));
    }
    if !target.version_id.is_empty() {
        let list: wire::ListTaskArtifactsResponse = post(
            session,
            "/sub-agent/agent/task/artifact/list",
            wire::ListTaskArtifactsRequest {
                conversation_id: target.conversation_id.clone(),
            },
        )
        .await?;
        let artifact = list
            .artifacts
            .iter()
            .find(|a| {
                a.artifact_id == target.artifact_id && a.conversation_id == target.conversation_id
            })
            .ok_or_else(|| MobileError::invalid_input("mobile.agent.artifactMissing"))?;
        validate_name(&artifact.name)?;
        let response: wire::GetArtifactVersionBodyResponse = post(
            session,
            "/sub-agent/agent/task/artifact/body/get",
            wire::GetArtifactVersionBodyRequest {
                version_id: target.version_id.clone(),
            },
        )
        .await?;
        let version = response
            .version
            .filter(|v| {
                v.version_id == target.version_id
                    && v.artifact_id == target.artifact_id
                    && v.created_by == actor
            })
            .ok_or_else(|| MobileError::invalid_input("mobile.agent.artifactChanged"))?;
        verify(response.body.as_bytes(), version.size, &version.sha256)?;
        return Ok(OriginalArtifact {
            name: artifact.name.clone(),
            mime: version.content_type,
            bytes: response.body.into_bytes(),
        });
    }
    let response: wire::GetTurnArtifactResponse = post(
        session,
        "/sub-agent/agent/turn/artifact/get",
        wire::GetTurnArtifactRequest {
            artifact_id: target.artifact_id.clone(),
        },
    )
    .await?;
    let artifact = response
        .artifact
        .filter(|a| {
            a.artifact_id == target.artifact_id && a.conversation_id == target.conversation_id
        })
        .ok_or_else(|| MobileError::invalid_input("mobile.agent.artifactMissing"))?;
    validate_name(&artifact.name)?;
    if artifact.size > OUTPUT_LIMIT as u64 {
        return Err(MobileError::invalid_input("mobile.agent.artifactTooLarge"));
    }
    let key = artifact
        .locator
        .as_ref()
        .map(|l| l.station_object_ref.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| MobileError::invalid_input("mobile.agent.artifactLocalOnly"))?;
    let client = authenticated_client(REQUEST_TIMEOUT, "agent_artifact")?;
    let mut url = fixed_url(session, "/sub-oss/file")?;
    url.query_pairs_mut()
        .append_pair("key", key.strip_prefix("oss:").unwrap_or(key));
    let response = authenticated_request(&client, session, Method::GET, url)
        .header("If-Match", format!("\"{}\"", artifact.sha256))
        .send()
        .await
        .map_err(|_| MobileError::station_transport("mobile.agent.artifactReadFailed"))?;
    let response = response_projection_bounded("agent_artifact", response, OUTPUT_LIMIT).await?;
    if !(200..300).contains(&response.status) {
        return Err(MobileError::station_transport(
            "mobile.agent.artifactUnauthorized",
        ));
    }
    verify(&response.body_bytes, artifact.size, &artifact.sha256)?;
    Ok(OriginalArtifact {
        name: artifact.name,
        mime: artifact.mime_type,
        bytes: response.body_bytes,
    })
}

impl OriginalArtifact {
    pub(crate) fn stage_copy(&self, root: &std::path::Path) -> MobileResult<StagedArtifactCopy> {
        Ok(StagedArtifactCopy { path: self.stage(root)?, root: root.into(), retained: false })
    }

    pub(crate) fn text(&self) -> Option<&str> {
        if self.bytes.len() > DOCUMENT_LIMIT
            || self.bytes.contains(&0)
            || !(self.mime.starts_with("text/")
                || matches!(
                    self.mime.split(';').next().unwrap_or(""),
                    "application/json"
                        | "application/x-ndjson"
                        | "application/yaml"
                        | "application/toml"
                        | "application/xml"
                ))
        {
            return None;
        }
        std::str::from_utf8(&self.bytes).ok()
    }
    /// Private disposable copies share the existing platform file-handoff owner.
    pub(crate) fn stage(&self, root: &std::path::Path) -> MobileResult<std::path::PathBuf> {
        validate_name(&self.name)?;
        messaging_native_filesystem::file_access::AttachmentFileAccess::stage_original_copy(
            root,
            &self.name,
            std::io::Cursor::new(&self.bytes),
            self.bytes.len() as u64,
            &Sha256::digest(&self.bytes).into(),
        )
        .map_err(|_| MobileError::invalid_input("mobile.agent.artifactStageFailed"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_integrity_and_safe_names_are_required() {
        let bytes = b"immutable v1";
        let sha = format!("{:x}", Sha256::digest(bytes));
        assert!(verify(bytes, bytes.len() as u64, &sha).is_ok());
        assert!(verify(b"immutable v2", bytes.len() as u64, &sha).is_err());
        assert!(verify(bytes, bytes.len() as u64 + 1, &sha).is_err());
        for name in ["../file", "file\\path", ".", "..", "file\n.txt"] {
            assert!(validate_name(name).is_err());
        }
        let original = OriginalArtifact {
            name: "v1.txt".into(),
            mime: "text/plain".into(),
            bytes: bytes.to_vec(),
        };
        let root = std::env::temp_dir().join(ulid::Ulid::new().to_string());
        let path = original.stage(&root).unwrap();
        assert_eq!(std::fs::read(path).unwrap(), bytes);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn private_copy_drop_cleans_unpublished_bytes_but_preserves_external_read_lifetime() {
        let root = std::env::temp_dir().join(ulid::Ulid::new().to_string());
        let original = OriginalArtifact { name: "v1.txt".into(), mime: "text/plain".into(),
            bytes: b"immutable v1".to_vec() };
        let copy = original.stage_copy(&root).unwrap();
        let unpublished = copy.path().to_path_buf();
        drop(copy);
        assert!(!unpublished.exists());
        let mut copy = original.stage_copy(&root).unwrap();
        let external = copy.path().to_path_buf();
        copy.retain_external_handoff();
        drop(copy);
        assert_eq!(std::fs::read(&external).unwrap(), original.bytes);
        messaging_native_filesystem::file_access::AttachmentFileAccess::discard_copy(&root, &external).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}
