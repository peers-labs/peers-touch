use std::io::Read;
use std::time::Duration;

use messaging_core::proto::chat::{
    ReadConversationRecoveryHistoryRequest, ReadConversationRecoveryHistoryResponse,
};
use messaging_core::proto::recovery::{
    ReadLatestRecoveryRevisionRequest, ReadLatestRecoveryRevisionResponse,
};
use messaging_core::recovery::{
    commit::{master_for_phrase, RestoredRecoveryMaster},
    reconcile::reconcile_archive, CanonicalRecoveryKdf, DecodedRecoveryRevision,
    MessagingRecoveryArchive, RecoveryReconciliation,
};
use prost::Message;
use reqwest::blocking::Client;
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use zeroize::Zeroizing;

use crate::runtime::oauth::session::AuthenticatedNativeSession;

use super::transport::post_proto;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_RECOVERY_REVISION_BYTES: usize = 64 * 1024 * 1024;

/// Fetch the actor's latest recovery revision without requiring the phrase.
/// `Ok(None)` means the Station holds no revision (HTTP 404): no recovery
/// path is possible on this account and the UI must not ask for a phrase.
pub fn fetch_latest_revision(
    station_origin: &str,
    access_token: &str,
) -> Result<Option<ReadLatestRecoveryRevisionResponse>, String> {
    if station_origin.trim().is_empty() || access_token.trim().is_empty() {
        return Err("messaging recovery scope is incomplete".to_string());
    }
    let request = ReadLatestRecoveryRevisionRequest {};
    let client = Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| format!("build messaging recovery transport: {error}"))?;
    let response = client
        .get(format!(
            "{}/recovery/latest",
            station_origin.trim_end_matches('/')
        ))
        .header(AUTHORIZATION, format!("Bearer {access_token}"))
        .header(CONTENT_TYPE, "application/protobuf")
        .header(ACCEPT, "application/protobuf")
        .body(request.encode_to_vec())
        .send()
        .map_err(|error| format!("fetch messaging recovery revision: {error}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RECOVERY_REVISION_BYTES as u64)
    {
        return Err("messaging recovery revision exceeds the client limit".to_string());
    }
    let mut body = Vec::new();
    response
        .take((MAX_RECOVERY_REVISION_BYTES + 1) as u64)
        .read_to_end(&mut body)
        .map_err(|error| format!("read messaging recovery revision: {error}"))?;
    if !status.is_success() {
        return Err(format!(
            "messaging recovery Station returned HTTP {}",
            status.as_u16()
        ));
    }
    if body.len() > MAX_RECOVERY_REVISION_BYTES {
        return Err("messaging recovery revision exceeds the client limit".to_string());
    }
    let revision = ReadLatestRecoveryRevisionResponse::decode(body.as_slice())
        .map_err(|_| "messaging recovery Station response is invalid".to_string())?;
    if revision.revision_id.trim().is_empty()
        || revision.encrypted_archive.is_empty()
        || revision.encrypted_archive_sha256.len() != 32
    {
        // Treat an empty/incomplete revision the same as missing: there is
        // nothing a phrase could decode.
        return Ok(None);
    }
    Ok(Some(revision))
}

pub(crate) fn reconcile_restore(
    session: &AuthenticatedNativeSession,
    archive: &MessagingRecoveryArchive,
) -> Result<RecoveryReconciliation, String> {
    if archive.ptid != session.actor_ptid() {
        return Err("messaging recovery actor does not match the native session".into());
    }
    let read = |id: &str, after_seq, limit| -> Result<ReadConversationRecoveryHistoryResponse, String> {
        post_proto(
            session.station_origin(),
            session.access_token(),
            session.device_id(),
            "/conversation/recovery/history",
            &ReadConversationRecoveryHistoryRequest { conversation_id: id.into(), after_seq, limit },
        )
        .map_err(|error| format!("read messaging recovery authority history: {error}"))
    };
    reconcile_archive(
        archive,
        |conversation| {
            let response = read(&conversation.conversation_id, 0, 0)?;
            Ok((response.head.ok_or("messaging recovery authority head is missing")?, ()))
        },
        |_, id, after_seq, limit| read(id, after_seq, limit).map(|response| response.events),
    )
}

pub fn fetch_and_decode_latest(
    station_origin: &str,
    access_token: &str,
    actor_ptid: &str,
    recovery_phrase: &str,
) -> Result<(DecodedRecoveryRevision, RestoredRecoveryMaster), String> {
    if station_origin.trim().is_empty()
        || access_token.trim().is_empty()
        || actor_ptid.trim().is_empty()
    {
        return Err("messaging recovery scope is incomplete".to_string());
    }
    let revision = fetch_latest_revision(station_origin, access_token)?
        .ok_or_else(|| "messaging recovery revision is incomplete".to_string())?;
    let phrase = Zeroizing::new(recovery_phrase.trim().to_string());
    let decoded = messaging_core::recovery::decode_recovery_revision(
        &CanonicalRecoveryKdf,
        phrase.as_str(),
        actor_ptid,
        &revision.revision_id,
        &revision.encrypted_archive,
        &revision.encrypted_archive_sha256,
    )?;
    if revision.recovery_epoch != 0 && revision.recovery_epoch != decoded.recovery_epoch {
        return Err("messaging recovery Station epoch does not match the archive".to_string());
    }
    let material = RestoredRecoveryMaster {
        revision_id: revision.revision_id,
        epoch: decoded.recovery_epoch,
        master: master_for_phrase(phrase.as_str(), actor_ptid, decoded.recovery_epoch)?,
        publication_bound: revision.recovery_epoch == decoded.recovery_epoch,
    };
    Ok((decoded, material))
}

#[cfg(test)]
mod tests {
    use super::*;
    use messaging_core::recovery::MessagingRecoveryArchive;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon \
        abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon \
        abandon abandon abandon abandon abandon art";

    #[test]
    fn latest_revision_uses_the_station_protobuf_request_contract() {
        let revision = ReadLatestRecoveryRevisionResponse {
            revision_id: "revision-1".into(),
            encrypted_archive: vec![1, 2, 3],
            encrypted_archive_sha256: vec![9; 32],
            ..Default::default()
        };
        let protobuf = revision.encode_to_vec();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                request.push_str(&line);
            }
            // Station's typed handler selects its response from request
            // Content-Type; Accept alone does not select binary protobuf.
            let binary = request.lines().any(|line| {
                line.split_once(':').is_some_and(|(name, value)| {
                    name.eq_ignore_ascii_case("content-type")
                        && value.trim() == "application/protobuf"
                })
            });
            let (content_type, body) = if binary {
                ("application/protobuf", protobuf)
            } else {
                ("application/json", br#"{"revisionId":"revision-1"}"#.to_vec())
            };
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len(),
            )
            .unwrap();
            stream.write_all(&body).unwrap();
            request
        });

        let result = fetch_latest_revision(&origin, "fixture-token");
        let request = server.join().unwrap();

        assert_eq!(result.unwrap(), Some(revision));
        assert!(request.starts_with("GET /recovery/latest HTTP/1.1\r\n"));
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer fixture-token"));
    }

    #[test]
    fn decodes_the_canonical_messaging_recovery_archive() {
        let archive = MessagingRecoveryArchive {
            ptid: "ptid:alice".to_string(),
            actor_identity_seed: [7; 32],
            actor_profile_version: 3,
            conversations: Vec::new(),
            messages: Vec::new(),
            retention_floors: Vec::new(),
            authority_heads: Vec::new(),
            redaction_tombstones: Vec::new(),
            attachments: Vec::new(),
            trust: Vec::new(),
        };
        let encoded = messaging_core::recovery::encode_recovery_revision(
            &CanonicalRecoveryKdf,
            PHRASE,
            "revision-1",
            "device-1",
            1,
            1,
            &archive,
        )
        .unwrap();

        let decoded = messaging_core::recovery::decode_recovery_revision(
            &CanonicalRecoveryKdf,
            PHRASE,
            "ptid:alice",
            "revision-1",
            &encoded.bytes,
            &encoded.sha256,
        )
        .unwrap();

        assert_eq!(decoded.archive, archive);
    }
}
