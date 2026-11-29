use super::types::{
    DecodedRecoveryRevision, EncodedRecoveryRevision, MessagingRecoveryArchive,
    RecoveryAttachmentMetadata, RecoveryAuthorityHead, RecoveryConversationProjection,
    RecoveryMessageProjection, RecoveryMessageRedactionTombstone, RecoveryRetentionFloor,
    RecoveryTrustRecord, MESSAGING_RECOVERY_FORMAT_VERSION,
    MESSAGING_RECOVERY_SUPPORTED_FORMAT_VERSIONS,
};
use crate::codec::private_content::validate_attachment_plaintext_metadata;
use crate::proto::actor_ref;
use crate::proto::chat::AttachmentPlaintextMetadata;
use crate::proto::recovery::{
    OpaqueRecoveryArchiveManifest, OpaqueRecoveryArchiveSection, OpaqueRecoveryArchiveSectionKind,
};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use prost::Message;
use rand::{rngs::OsRng, RngCore};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

const BACKUP_NONCE_BYTES: usize = 12;

pub trait RecoveryKdf: Send + Sync {
    type Params: Serialize + for<'de> Deserialize<'de>;

    fn default_params(&self) -> Self::Params;
    fn derive_key(&self, passphrase: &[u8], params: &Self::Params) -> Result<[u8; 32], String>;
    fn validate_mnemonic(&self, phrase: &str) -> Result<(), String>;
}

#[derive(Serialize, Deserialize)]
struct RecoveryRevisionEnvelope<P> {
    kdf: P,
    #[serde(default = "initial_recovery_epoch")]
    recovery_epoch: u64,
    manifest: Vec<u8>,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct ActorIdentitySection {
    seed: [u8; 32],
    profile_version: u64,
    #[serde(default = "initial_recovery_epoch")]
    recovery_epoch: u64,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct MessageHistorySection<M: Zeroize = RecoveryMessageProjection> {
    conversations: Vec<RecoveryConversationProjection>,
    messages: Vec<M>,
    retention_floors: Vec<RecoveryRetentionFloor>,
    authority_heads: Vec<RecoveryAuthorityHead>,
    redaction_tombstones: Vec<RecoveryMessageRedactionTombstone>,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(deny_unknown_fields)]
struct RecoveryMessageProjectionV5 {
    conversation_id: String,
    event_id: String,
    event_sequence: i64,
    authority_event_hash: Vec<u8>,
    message_id: String,
    sender_ptid: String,
    sender_device_id: String,
    plaintext: String,
    retracted: bool,
    committed_at_unix_ms: i64,
}

impl From<RecoveryMessageProjectionV5> for RecoveryMessageProjection {
    fn from(mut legacy: RecoveryMessageProjectionV5) -> Self {
        Self {
            conversation_id: std::mem::take(&mut legacy.conversation_id),
            event_id: std::mem::take(&mut legacy.event_id),
            event_sequence: legacy.event_sequence,
            authority_event_hash: std::mem::take(&mut legacy.authority_event_hash),
            message_id: std::mem::take(&mut legacy.message_id),
            sender_ptid: std::mem::take(&mut legacy.sender_ptid),
            sender_device_id: std::mem::take(&mut legacy.sender_device_id),
            plaintext: std::mem::take(&mut legacy.plaintext),
            // v5 never recorded these values. Do not infer them from text or heads.
            reply_to_message_id: None,
            thread_root_message_id: None,
            edited_text: None,
            edited_at_unix_ms: None,
            retracted: legacy.retracted,
            committed_at_unix_ms: legacy.committed_at_unix_ms,
        }
    }
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct AttachmentSection {
    attachments: Vec<RecoveryAttachmentMetadata>,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct TrustSection {
    trust: Vec<RecoveryTrustRecord>,
}

#[derive(Serialize)]
struct ActorIdentitySectionRef<'a> {
    seed: &'a [u8; 32],
    profile_version: u64,
    recovery_epoch: u64,
}

#[derive(Serialize)]
struct MessageHistorySectionRef<'a> {
    conversations: &'a [RecoveryConversationProjection],
    messages: &'a [RecoveryMessageProjection],
    retention_floors: &'a [RecoveryRetentionFloor],
    authority_heads: &'a [RecoveryAuthorityHead],
    redaction_tombstones: &'a [RecoveryMessageRedactionTombstone],
}

#[derive(Serialize)]
struct AttachmentSectionRef<'a> {
    attachments: &'a [RecoveryAttachmentMetadata],
}

#[derive(Serialize)]
struct TrustSectionRef<'a> {
    trust: &'a [RecoveryTrustRecord],
}

pub fn encode_recovery_revision<K: RecoveryKdf>(
    kdf_provider: &K,
    recovery_phrase: &str,
    revision_id: &str,
    created_by_device_id: &str,
    created_at_unix_ms: i64,
    recovery_epoch: u64,
    archive: &MessagingRecoveryArchive,
) -> Result<EncodedRecoveryRevision, String> {
    validate_archive_identity(
        kdf_provider,
        recovery_phrase,
        revision_id,
        created_by_device_id,
        archive,
    )?;
    if recovery_epoch == 0 || recovery_epoch > i64::MAX as u64 {
        return Err("messaging recovery epoch is invalid".to_string());
    }
    let params = kdf_provider.default_params();
    let key = Zeroizing::new(kdf_provider.derive_key(recovery_phrase.as_bytes(), &params)?);

    let mut sections = Vec::new();
    sections.push(encrypt_section(
        &key,
        archive,
        revision_id,
        MESSAGING_RECOVERY_FORMAT_VERSION,
        OpaqueRecoveryArchiveSectionKind::ActorIdentity,
        &ActorIdentitySectionRef {
            seed: &archive.actor_identity_seed,
            profile_version: archive.actor_profile_version,
            recovery_epoch,
        },
        1,
    )?);
    sections.push(encrypt_section(
        &key,
        archive,
        revision_id,
        MESSAGING_RECOVERY_FORMAT_VERSION,
        OpaqueRecoveryArchiveSectionKind::MessageHistory,
        &MessageHistorySectionRef {
            conversations: &archive.conversations,
            messages: &archive.messages,
            retention_floors: &archive.retention_floors,
            authority_heads: &archive.authority_heads,
            redaction_tombstones: &archive.redaction_tombstones,
        },
        (archive.conversations.len()
            + archive.messages.len()
            + archive.retention_floors.len()
            + archive.authority_heads.len()
            + archive.redaction_tombstones.len()) as u64,
    )?);
    sections.push(encrypt_section(
        &key,
        archive,
        revision_id,
        MESSAGING_RECOVERY_FORMAT_VERSION,
        OpaqueRecoveryArchiveSectionKind::AttachmentMetadata,
        &AttachmentSectionRef {
            attachments: &archive.attachments,
        },
        archive.attachments.len() as u64,
    )?);
    sections.push(encrypt_section(
        &key,
        archive,
        revision_id,
        MESSAGING_RECOVERY_FORMAT_VERSION,
        OpaqueRecoveryArchiveSectionKind::Trust,
        &TrustSectionRef {
            trust: &archive.trust,
        },
        archive.trust.len() as u64,
    )?);
    let mut manifest = OpaqueRecoveryArchiveManifest {
        format_version: MESSAGING_RECOVERY_FORMAT_VERSION,
        actor: Some(actor_ref(&archive.ptid)),
        revision_id: revision_id.to_string(),
        sections,
        archive_sha256: Vec::new(),
        created_at: Some(prost_types::Timestamp {
            seconds: created_at_unix_ms.div_euclid(1_000),
            nanos: (created_at_unix_ms.rem_euclid(1_000) * 1_000_000) as i32,
        }),
        created_by_device_id: created_by_device_id.to_string(),
    };
    manifest.archive_sha256 = manifest_hash(&manifest);
    let envelope = RecoveryRevisionEnvelope {
        kdf: params,
        recovery_epoch,
        manifest: manifest.encode_to_vec(),
    };
    let bytes = serde_json::to_vec(&envelope).map_err(|error| error.to_string())?;
    let sha256 = Sha256::digest(&bytes).into();
    Ok(EncodedRecoveryRevision {
        revision_id: revision_id.to_string(),
        format_version: MESSAGING_RECOVERY_FORMAT_VERSION,
        recovery_epoch,
        bytes,
        sha256,
    })
}

pub fn decode_recovery_revision<K: RecoveryKdf>(
    kdf_provider: &K,
    recovery_phrase: &str,
    expected_ptid: &str,
    expected_revision_id: &str,
    encoded: &[u8],
    expected_sha256: &[u8],
) -> Result<DecodedRecoveryRevision, String> {
    kdf_provider.validate_mnemonic(recovery_phrase)?;
    if expected_ptid.trim().is_empty()
        || expected_revision_id.trim().is_empty()
        || expected_sha256.len() != 32
        || Sha256::digest(encoded).as_slice() != expected_sha256
    {
        return Err("messaging recovery revision binding is invalid".to_string());
    }
    let envelope: RecoveryRevisionEnvelope<K::Params> =
        serde_json::from_slice(encoded).map_err(|_| "messaging recovery envelope invalid")?;
    if envelope.recovery_epoch == 0 || envelope.recovery_epoch > i64::MAX as u64 {
        return Err("messaging recovery epoch is invalid".to_string());
    }
    let manifest = OpaqueRecoveryArchiveManifest::decode(envelope.manifest.as_slice())
        .map_err(|_| "messaging recovery manifest invalid")?;
    let manifest_ptid = recovery_manifest_ptid(&manifest)?.to_string();
    if !MESSAGING_RECOVERY_SUPPORTED_FORMAT_VERSIONS.contains(&manifest.format_version)
        || manifest_ptid != expected_ptid
        || manifest.revision_id != expected_revision_id
        || manifest.archive_sha256.len() != 32
        || manifest_hash(&manifest) != manifest.archive_sha256
    {
        return Err("messaging recovery manifest binding is invalid".to_string());
    }
    let key = Zeroizing::new(kdf_provider.derive_key(recovery_phrase.as_bytes(), &envelope.kdf)?);
    let mut identity: ActorIdentitySection = decrypt_required_section(
        &key,
        &manifest,
        OpaqueRecoveryArchiveSectionKind::ActorIdentity,
    )?;
    if identity.recovery_epoch != envelope.recovery_epoch {
        return Err("messaging recovery epoch binding is invalid".to_string());
    }
    let mut history: MessageHistorySection = if manifest.format_version == 5 {
        let mut legacy: MessageHistorySection<RecoveryMessageProjectionV5> =
            decrypt_required_section(
                &key,
                &manifest,
                OpaqueRecoveryArchiveSectionKind::MessageHistory,
            )?;
        MessageHistorySection {
            conversations: std::mem::take(&mut legacy.conversations),
            messages: std::mem::take(&mut legacy.messages)
                .into_iter()
                .map(RecoveryMessageProjection::from)
                .collect(),
            retention_floors: std::mem::take(&mut legacy.retention_floors),
            authority_heads: std::mem::take(&mut legacy.authority_heads),
            redaction_tombstones: std::mem::take(&mut legacy.redaction_tombstones),
        }
    } else {
        decrypt_required_section(
            &key,
            &manifest,
            OpaqueRecoveryArchiveSectionKind::MessageHistory,
        )?
    };
    let mut attachments: AttachmentSection = decrypt_required_section(
        &key,
        &manifest,
        OpaqueRecoveryArchiveSectionKind::AttachmentMetadata,
    )?;
    let mut trust: TrustSection =
        decrypt_required_section(&key, &manifest, OpaqueRecoveryArchiveSectionKind::Trust)?;
    let archive = MessagingRecoveryArchive {
        ptid: manifest_ptid,
        actor_identity_seed: std::mem::take(&mut identity.seed),
        actor_profile_version: identity.profile_version,
        conversations: std::mem::take(&mut history.conversations),
        messages: std::mem::take(&mut history.messages),
        retention_floors: std::mem::take(&mut history.retention_floors),
        authority_heads: std::mem::take(&mut history.authority_heads),
        redaction_tombstones: std::mem::take(&mut history.redaction_tombstones),
        attachments: std::mem::take(&mut attachments.attachments),
        trust: std::mem::take(&mut trust.trust),
    };
    validate_archive(&archive)?;
    Ok(DecodedRecoveryRevision {
        recovery_epoch: envelope.recovery_epoch,
        archive,
    })
}

fn initial_recovery_epoch() -> u64 {
    1
}

fn recovery_conversation_scope_valid(
    conversation: &RecoveryConversationProjection,
) -> bool {
    use crate::proto::chat::{ConversationKind, ConversationScopeKind};

    let kind = ConversationKind::try_from(conversation.kind).ok();
    let federation_empty = conversation.federation_id.trim().is_empty();
    // Pre-v5 archives carry no scope discriminator: a Direct with an empty
    // federation id is a Local conversation; everything else was Federation.
    let scope = match ConversationScopeKind::try_from(conversation.scope_kind) {
        Ok(ConversationScopeKind::Local) => ConversationScopeKind::Local,
        Ok(ConversationScopeKind::Federation) => ConversationScopeKind::Federation,
        _ if kind == Some(ConversationKind::Direct) && federation_empty => {
            ConversationScopeKind::Local
        }
        _ => ConversationScopeKind::Federation,
    };
    match scope {
        ConversationScopeKind::Local => {
            kind == Some(ConversationKind::Direct) && federation_empty
        }
        ConversationScopeKind::Federation => !federation_empty,
        ConversationScopeKind::Unspecified => false,
    }
}

fn recovery_conversation_members_valid(
    conversation: &RecoveryConversationProjection,
    archive_actor: &str,
) -> bool {
    use crate::proto::chat::{ConversationKind, ConversationScopeKind, MemberRole};

    match conversation.member_ptids.as_slice() {
        [] => false,
        [member] => {
            conversation.kind == ConversationKind::Direct as i32
                && conversation.scope_kind == ConversationScopeKind::Local as i32
                && member == &conversation.owner_ptid
                && member == archive_actor
                && conversation.member_roles.get(member) == Some(&(MemberRole::Member as i32))
        }
        _ => true,
    }
}

pub fn validate_archive(archive: &MessagingRecoveryArchive) -> Result<(), String> {
    let message_ids = archive
        .messages
        .iter()
        .map(|message| message.message_id.as_str())
        .collect::<HashSet<_>>();
    let message_keys = archive
        .messages
        .iter()
        .map(|message| {
            (
                message.conversation_id.as_str(),
                message.message_id.as_str(),
            )
        })
        .collect::<HashSet<_>>();
    let conversation_station_by_id = archive
        .conversations
        .iter()
        .map(|conversation| {
            (
                conversation.conversation_id.as_str(),
                conversation.authority_station_id.as_str(),
            )
        })
        .collect::<HashMap<_, _>>();
    let mut authority_head_by_conversation = HashMap::new();
    for head in &archive.authority_heads {
        if authority_head_by_conversation
            .insert(head.conversation_id.as_str(), head)
            .is_some()
        {
            return Err("messaging recovery archive has duplicate authority heads".to_string());
        }
    }
    let mut retention_floor_by_conversation = HashMap::new();
    for floor in &archive.retention_floors {
        if retention_floor_by_conversation
            .insert(
                floor.conversation_id.as_str(),
                floor.pruned_through_sequence,
            )
            .is_some()
        {
            return Err("messaging recovery archive has duplicate retention floors".to_string());
        }
    }
    let mut redaction_keys = HashSet::new();
    for tombstone in &archive.redaction_tombstones {
        if !redaction_keys.insert((
            tombstone.conversation_id.as_str(),
            tombstone.message_id.as_str(),
            tombstone.kind.as_str(),
        )) {
            return Err(
                "messaging recovery archive has duplicate redaction tombstones".to_string(),
            );
        }
    }
    if archive.ptid.trim().is_empty()
        || archive.actor_profile_version == 0
        || archive.conversations.iter().any(|conversation| {
            conversation.conversation_id.trim().is_empty()
                || conversation.authority_station_id.trim().is_empty()
                || !recovery_conversation_scope_valid(conversation)
                || conversation.kind == 0
                || conversation.owner_ptid.trim().is_empty()
                || !recovery_conversation_members_valid(conversation, &archive.ptid)
                || conversation.member_roles.len() != conversation.member_ptids.len()
                || conversation
                    .member_ptids
                    .iter()
                    .any(|ptid| !conversation.member_roles.contains_key(ptid))
                || conversation.member_roles.iter().any(|(ptid, role)| {
                    ptid.trim().is_empty()
                        || !matches!(
                            crate::proto::chat::MemberRole::try_from(*role),
                            Ok(crate::proto::chat::MemberRole::Member
                                | crate::proto::chat::MemberRole::Admin
                                | crate::proto::chat::MemberRole::Owner)
                        )
                })
                || !authority_head_by_conversation
                    .contains_key(conversation.conversation_id.as_str())
                || conversation.membership_epoch < 0
                || conversation.mls_epoch < 0
                || conversation.updated_at_unix_ms <= 0
        })
        || archive.messages.iter().any(|message| {
            message.conversation_id.trim().is_empty()
                || message.event_id.trim().is_empty()
                || message.event_sequence <= 0
                || message.authority_event_hash.len() != 32
                || message.authority_event_hash.iter().all(|byte| *byte == 0)
                || retention_floor_by_conversation
                    .get(message.conversation_id.as_str())
                    .is_some_and(|floor| message.event_sequence <= *floor)
                || message.message_id.trim().is_empty()
                || message.sender_ptid.trim().is_empty()
                || message.sender_device_id.trim().is_empty()
                || [
                    &message.reply_to_message_id,
                    &message.thread_root_message_id,
                ]
                .into_iter()
                .any(|id| id.as_ref().is_some_and(|value| value.trim().is_empty()))
                || message.edited_text.is_some() != message.edited_at_unix_ms.is_some()
                || message.edited_at_unix_ms.is_some_and(|time| time <= 0)
                || authority_head_by_conversation
                    .get(message.conversation_id.as_str())
                    .is_none_or(|head| {
                        message.event_sequence > head.event_sequence
                            || (message.event_sequence == head.event_sequence
                                && message.authority_event_hash != head.event_hash)
                    })
                || (message.retracted
                    && (!message.plaintext.is_empty()
                        || message.edited_text.is_some()
                        || message.edited_at_unix_ms.is_some()
                        || !redaction_keys.contains(&(
                            message.conversation_id.as_str(),
                            message.message_id.as_str(),
                            "retracted",
                        ))))
        })
        || archive.retention_floors.iter().any(|floor| {
            floor.station_peer_id.trim().is_empty()
                || floor.conversation_id.trim().is_empty()
                || conversation_station_by_id.get(floor.conversation_id.as_str())
                    != Some(&floor.station_peer_id.as_str())
                || floor.pruned_through_sequence <= 0
                || floor.authority_event_hash.len() != 32
                || floor.authority_event_hash.iter().all(|byte| *byte == 0)
                || !matches!(floor.reason.as_str(), "policy" | "manual_clear")
                || floor.updated_at_unix_ms <= 0
                || authority_head_by_conversation
                    .get(floor.conversation_id.as_str())
                    .is_none_or(|head| {
                        floor.pruned_through_sequence > head.event_sequence
                            || (floor.pruned_through_sequence == head.event_sequence
                                && floor.authority_event_hash != head.event_hash)
                    })
        })
        || archive.authority_heads.iter().any(|head| {
            head.conversation_id.trim().is_empty()
                || !conversation_station_by_id.contains_key(head.conversation_id.as_str())
                || head.event_sequence <= 0
                || head.event_hash.len() != 32
                || head.event_hash.iter().all(|byte| *byte == 0)
                || head.updated_at_unix_ms <= 0
        })
        || archive.redaction_tombstones.iter().any(|tombstone| {
            tombstone.conversation_id.trim().is_empty()
                || tombstone.message_id.trim().is_empty()
                || !matches!(tombstone.kind.as_str(), "hidden_for_actor" | "retracted")
                || !conversation_station_by_id.contains_key(tombstone.conversation_id.as_str())
                || tombstone.authority_sequence <= 0
                || tombstone.authority_event_hash.len() != 32
                || tombstone.authority_event_hash.iter().all(|byte| *byte == 0)
                || tombstone.applied_at_unix_ms <= 0
                || authority_head_by_conversation
                    .get(tombstone.conversation_id.as_str())
                    .is_none_or(|head| {
                        tombstone.authority_sequence > head.event_sequence
                            || (tombstone.authority_sequence == head.event_sequence
                                && tombstone.authority_event_hash != head.event_hash)
                    })
                || (tombstone.kind == "hidden_for_actor"
                    && message_keys.contains(&(
                        tombstone.conversation_id.as_str(),
                        tombstone.message_id.as_str(),
                    )))
                || (tombstone.kind == "retracted"
                    && archive.messages.iter().any(|message| {
                        message.conversation_id == tombstone.conversation_id
                            && message.message_id == tombstone.message_id
                            && (!message.retracted || !message.plaintext.is_empty())
                    }))
        })
        || archive.attachments.iter().any(|attachment| {
            attachment.message_id.trim().is_empty()
                || attachment.attachment_id.trim().is_empty()
                || !message_ids.contains(attachment.message_id.as_str())
                || AttachmentPlaintextMetadata::decode(attachment.metadata.as_slice())
                    .ok()
                    .filter(|metadata| metadata.attachment_id == attachment.attachment_id)
                    .and_then(|metadata| {
                        validate_attachment_plaintext_metadata(&metadata)
                            .ok()
                            .map(|_| metadata)
                    })
                    .is_none()
        })
        || archive
            .trust
            .iter()
            .any(|trust| trust.peer_ptid.trim().is_empty() || trust.fingerprint.trim().is_empty())
    {
        return Err("messaging recovery archive is invalid".to_string());
    }
    Ok(())
}

fn validate_archive_identity<K: RecoveryKdf>(
    kdf_provider: &K,
    phrase: &str,
    revision_id: &str,
    device_id: &str,
    archive: &MessagingRecoveryArchive,
) -> Result<(), String> {
    kdf_provider.validate_mnemonic(phrase)?;
    if revision_id.trim().is_empty() || device_id.trim().is_empty() {
        return Err("messaging recovery revision identity is incomplete".to_string());
    }
    validate_archive(archive)
}

fn encrypt_section<T: Serialize>(
    key: &[u8; 32],
    archive: &MessagingRecoveryArchive,
    revision_id: &str,
    format_version: u32,
    kind: OpaqueRecoveryArchiveSectionKind,
    value: &T,
    record_count: u64,
) -> Result<OpaqueRecoveryArchiveSection, String> {
    let plaintext = Zeroizing::new(serde_json::to_vec(value).map_err(|error| error.to_string())?);
    let mut nonce = [0_u8; BACKUP_NONCE_BYTES];
    OsRng.fill_bytes(&mut nonce);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "recovery AES init failed")?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: &plaintext,
                aad: &section_aad(format_version, &archive.ptid, revision_id, kind),
            },
        )
        .map_err(|_| "recovery section encryption failed")?;
    let mut sealed = nonce.to_vec();
    sealed.extend_from_slice(&ciphertext);
    Ok(OpaqueRecoveryArchiveSection {
        kind: kind as i32,
        ciphertext_sha256: Sha256::digest(&sealed).to_vec(),
        ciphertext: sealed,
        record_count,
    })
}

fn decrypt_required_section<T: DeserializeOwned>(
    key: &[u8; 32],
    manifest: &OpaqueRecoveryArchiveManifest,
    kind: OpaqueRecoveryArchiveSectionKind,
) -> Result<T, String> {
    let matches = manifest
        .sections
        .iter()
        .filter(|section| section.kind == kind as i32)
        .collect::<Vec<_>>();
    if matches.len() != 1 {
        return Err("messaging recovery section set is invalid".to_string());
    }
    let section = matches[0];
    if section.ciphertext.len() <= BACKUP_NONCE_BYTES
        || section.ciphertext_sha256.len() != 32
        || Sha256::digest(&section.ciphertext).as_slice() != section.ciphertext_sha256
    {
        return Err("messaging recovery section hash invalid".to_string());
    }
    let (nonce, ciphertext) = section.ciphertext.split_at(BACKUP_NONCE_BYTES);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "recovery AES init failed")?;
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: &section_aad(
                        manifest.format_version,
                        recovery_manifest_ptid(manifest)?,
                        &manifest.revision_id,
                        kind,
                    ),
                },
            )
            .map_err(|_| "messaging recovery phrase or section integrity invalid")?,
    );
    serde_json::from_slice(&plaintext).map_err(|_| "messaging recovery section invalid".to_string())
}

fn recovery_manifest_ptid(manifest: &OpaqueRecoveryArchiveManifest) -> Result<&str, String> {
    manifest
        .actor
        .as_ref()
        .map(|actor| actor.ptid.as_str())
        .filter(|ptid| !ptid.trim().is_empty())
        .ok_or_else(|| "messaging recovery manifest actor is invalid".to_string())
}

fn section_aad(
    format_version: u32,
    ptid: &str,
    revision_id: &str,
    kind: OpaqueRecoveryArchiveSectionKind,
) -> Vec<u8> {
    format!(
        "peers-touch:messaging-recovery:{}:{}:{}:{}",
        format_version, ptid, revision_id, kind as i32
    )
    .into_bytes()
}

fn manifest_hash(manifest: &OpaqueRecoveryArchiveManifest) -> Vec<u8> {
    let mut input = manifest.clone();
    input.archive_sha256.clear();
    Sha256::digest(input.encode_to_vec()).to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codec::private_content::test_attachment_metadata;

    struct TestKdf;

    #[derive(Serialize, Deserialize)]
    struct TestKdfParams {
        salt: Vec<u8>,
    }

    impl RecoveryKdf for TestKdf {
        type Params = TestKdfParams;

        fn default_params(&self) -> TestKdfParams {
            let mut salt = vec![0u8; 16];
            OsRng.fill_bytes(&mut salt);
            TestKdfParams { salt }
        }

        fn derive_key(
            &self,
            passphrase: &[u8],
            params: &TestKdfParams,
        ) -> Result<[u8; 32], String> {
            let mut key = [0u8; 32];
            let mut h = Sha256::new();
            h.update(passphrase);
            h.update(&params.salt);
            key.copy_from_slice(&h.finalize());
            Ok(key)
        }

        fn validate_mnemonic(&self, phrase: &str) -> Result<(), String> {
            if phrase.split_whitespace().count() >= 12 {
                Ok(())
            } else {
                Err("mnemonic too short".to_string())
            }
        }
    }

    const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";

    fn archive() -> MessagingRecoveryArchive {
        MessagingRecoveryArchive {
            ptid: "ptid:alice".to_string(),
            actor_identity_seed: [7; 32],
            actor_profile_version: 4,
            conversations: vec![RecoveryConversationProjection {
                conversation_id: "conversation-1".to_string(),
                authority_station_id: "station-local".to_string(),
                federation_id: "federation-1".to_string(),
                scope_kind: crate::proto::chat::ConversationScopeKind::Federation as i32,
                kind: 1,
                name: String::new(),
                description: "Recovery description".to_string(),
                avatar_object_id: "oss://chat/avatar-1".to_string(),
                owner_ptid: "ptid:alice".to_string(),
                member_ptids: vec!["ptid:alice".to_string(), "ptid:bob".to_string()],
                member_roles: std::collections::BTreeMap::from([
                    (
                        "ptid:alice".to_string(),
                        crate::proto::chat::MemberRole::Owner as i32,
                    ),
                    (
                        "ptid:bob".to_string(),
                        crate::proto::chat::MemberRole::Member as i32,
                    ),
                ]),
                membership_epoch: 1,
                mls_epoch: 0,
                active: true,
                updated_at_unix_ms: 10,
            }],
            messages: vec![RecoveryMessageProjection {
                conversation_id: "conversation-1".to_string(),
                event_id: "event-7".to_string(),
                event_sequence: 7,
                authority_event_hash: vec![7; 32],
                message_id: "message-1".to_string(),
                sender_ptid: "ptid:bob".to_string(),
                sender_device_id: "bob-device".to_string(),
                plaintext: "exact plaintext".to_string(),
                reply_to_message_id: None,
                thread_root_message_id: None,
                edited_text: None,
                edited_at_unix_ms: None,
                retracted: false,
                committed_at_unix_ms: 10,
            }],
            retention_floors: vec![RecoveryRetentionFloor {
                station_peer_id: "station-local".to_string(),
                conversation_id: "conversation-1".to_string(),
                pruned_through_sequence: 6,
                authority_event_hash: vec![6; 32],
                policy_cutoff_unix_ms: Some(60),
                reason: "policy".to_string(),
                updated_at_unix_ms: 70,
            }],
            authority_heads: vec![RecoveryAuthorityHead {
                conversation_id: "conversation-1".to_string(),
                event_sequence: 7,
                event_hash: vec![7; 32],
                updated_at_unix_ms: 10,
            }],
            redaction_tombstones: Vec::new(),
            attachments: vec![RecoveryAttachmentMetadata {
                message_id: "message-1".to_string(),
                attachment_id: "attachment-1".to_string(),
                metadata: test_attachment_metadata("attachment-1").encode_to_vec(),
            }],
            trust: vec![RecoveryTrustRecord {
                peer_ptid: "ptid:bob".to_string(),
                fingerprint: "abcd".to_string(),
                verified_at_unix_ms: 11,
            }],
        }
    }

    fn rewrite_fixture_history(
        encoded: &EncodedRecoveryRevision,
        format_version: u32,
        rewrite: impl FnOnce(&mut serde_json::Value),
    ) -> EncodedRecoveryRevision {
        let mut envelope: RecoveryRevisionEnvelope<TestKdfParams> =
            serde_json::from_slice(&encoded.bytes).unwrap();
        let original = OpaqueRecoveryArchiveManifest::decode(envelope.manifest.as_slice()).unwrap();
        let key = Zeroizing::new(TestKdf.derive_key(PHRASE.as_bytes(), &envelope.kdf).unwrap());
        let fixture = archive();
        let mut manifest = original.clone();
        manifest.format_version = format_version;
        manifest.sections.clear();
        let mut rewrite = Some(rewrite);
        for section in &original.sections {
            let kind = OpaqueRecoveryArchiveSectionKind::try_from(section.kind).unwrap();
            let mut value: serde_json::Value =
                decrypt_required_section(&key, &original, kind).unwrap();
            if kind == OpaqueRecoveryArchiveSectionKind::MessageHistory {
                rewrite.take().unwrap()(&mut value);
            }
            manifest.sections.push(
                encrypt_section(
                    &key,
                    &fixture,
                    &original.revision_id,
                    format_version,
                    kind,
                    &value,
                    section.record_count,
                )
                .unwrap(),
            );
        }
        manifest.archive_sha256 = manifest_hash(&manifest);
        envelope.manifest = manifest.encode_to_vec();
        let bytes = serde_json::to_vec(&envelope).unwrap();
        EncodedRecoveryRevision {
            revision_id: encoded.revision_id.clone(),
            format_version,
            recovery_epoch: encoded.recovery_epoch,
            sha256: Sha256::digest(&bytes).into(),
            bytes,
        }
    }

    #[test]
    fn supported_format_relabelling_fails_section_authentication() {
        let encoded = encode_recovery_revision(
            &TestKdf,
            PHRASE,
            "revision-1",
            "alice-device",
            10,
            7,
            &archive(),
        )
        .unwrap();
        let legacy = rewrite_fixture_history(&encoded, 5, |history| {
            for message in history["messages"].as_array_mut().unwrap() {
                let message = message.as_object_mut().unwrap();
                for key in [
                    "reply_to_message_id",
                    "thread_root_message_id",
                    "edited_text",
                    "edited_at_unix_ms",
                ] {
                    message.remove(key);
                }
            }
        });
        for (source, other_version) in [(&encoded, 5), (&legacy, 6)] {
            let mut envelope: RecoveryRevisionEnvelope<TestKdfParams> =
                serde_json::from_slice(&source.bytes).unwrap();
            let mut manifest =
                OpaqueRecoveryArchiveManifest::decode(envelope.manifest.as_slice()).unwrap();
            manifest.format_version = other_version;
            manifest.archive_sha256 = manifest_hash(&manifest);
            envelope.manifest = manifest.encode_to_vec();
            let bytes = serde_json::to_vec(&envelope).unwrap();
            let hash = Sha256::digest(&bytes);
            assert_eq!(
                decode_recovery_revision(
                    &TestKdf,
                    PHRASE,
                    "ptid:alice",
                    "revision-1",
                    &bytes,
                    &hash,
                )
                .unwrap_err(),
                "messaging recovery phrase or section integrity invalid"
            );
        }
    }

    #[test]
    fn v5_archives_remain_readable_without_inventing_edit_or_reply_metadata() {
        let expected = archive();
        let encoded = encode_recovery_revision(
            &TestKdf, PHRASE, "revision-1", "alice-device", 10, 7, &expected,
        )
        .unwrap();
        assert_eq!(encoded.format_version, 6);
        // Re-encrypt every section with the real v5 AAD and v5 message shape.
        let legacy = rewrite_fixture_history(&encoded, 5, |history| {
            for message in history["messages"].as_array_mut().unwrap() {
                let message = message.as_object_mut().unwrap();
                for key in [
                    "reply_to_message_id",
                    "thread_root_message_id",
                    "edited_text",
                    "edited_at_unix_ms",
                ] {
                    message.remove(key);
                }
            }
        });
        let decoded = decode_recovery_revision(
            &TestKdf, PHRASE, "ptid:alice", "revision-1", &legacy.bytes, &legacy.sha256,
        )
        .unwrap();
        assert_eq!(decoded.recovery_epoch, 7);
        assert_eq!(decoded.archive, expected);

        let ambiguous = rewrite_fixture_history(&encoded, 5, |_| {});
        assert!(decode_recovery_revision(
            &TestKdf, PHRASE, "ptid:alice", "revision-1",
            &ambiguous.bytes, &ambiguous.sha256,
        )
        .is_err());
    }

    #[test]
    fn v6_requires_explicit_edit_and_reply_fields_and_rejects_unknown_formats() {
        let encoded = encode_recovery_revision(
            &TestKdf, PHRASE, "revision-1", "alice-device", 10, 1, &archive(),
        )
        .unwrap();
        for key in [
            "reply_to_message_id",
            "thread_root_message_id",
            "edited_text",
            "edited_at_unix_ms",
        ] {
            let missing = rewrite_fixture_history(&encoded, 6, |history| {
                history["messages"][0].as_object_mut().unwrap().remove(key);
            });
            assert!(decode_recovery_revision(
                &TestKdf, PHRASE, "ptid:alice", "revision-1", &missing.bytes, &missing.sha256,
            )
            .is_err(), "missing v6 field {key} was accepted");
        }
        for version in [4, 7] {
            let unsupported = rewrite_fixture_history(&encoded, version, |_| {});
            assert!(decode_recovery_revision(
                &TestKdf, PHRASE, "ptid:alice", "revision-1",
                &unsupported.bytes, &unsupported.sha256,
            )
            .is_err());
        }
    }

    #[test]
    fn recovery_revision_round_trips_all_sections() {
        let expected = archive();
        let encoded = encode_recovery_revision(
            &TestKdf,
            PHRASE,
            "revision-1",
            "alice-device",
            10,
            7,
            &expected,
        )
        .unwrap();
        let actual = decode_recovery_revision(
            &TestKdf,
            PHRASE,
            "ptid:alice",
            "revision-1",
            &encoded.bytes,
            &encoded.sha256,
        )
        .unwrap();
        assert_eq!(actual.recovery_epoch, 7);
        assert_eq!(actual.archive, expected);
    }

    #[test]
    fn local_direct_recovery_archive_allows_empty_federation() {
        let mut local = archive();
        local.conversations[0].scope_kind =
            crate::proto::chat::ConversationScopeKind::Local as i32;
        local.conversations[0].federation_id.clear();
        assert!(validate_archive(&local).is_ok());

        // Legacy pre-v5 projection without scope_kind infers Local for a
        // Direct with an empty federation id.
        let mut legacy = serde_json::to_value(archive()).unwrap();
        legacy["conversations"][0].as_object_mut().unwrap().remove("scope_kind");
        legacy["conversations"][0]["federation_id"] = serde_json::json!("");
        let legacy: MessagingRecoveryArchive = serde_json::from_value(legacy).unwrap();
        assert!(validate_archive(&legacy).is_ok());

        // Local scope is restricted to Direct conversations.
        let mut group_local = archive();
        group_local.conversations[0].scope_kind =
            crate::proto::chat::ConversationScopeKind::Local as i32;
        group_local.conversations[0].federation_id.clear();
        group_local.conversations[0].kind = crate::proto::chat::ConversationKind::Group as i32;
        assert!(validate_archive(&group_local).is_err());

        // Federation scope still requires a non-empty federation id.
        let mut federation_without_id = archive();
        federation_without_id.conversations[0].federation_id.clear();
        assert!(validate_archive(&federation_without_id).is_err());
    }

    #[test]
    fn saved_messages_survive_encrypted_recovery_without_accepting_other_singletons() {
        use crate::proto::chat::{ConversationKind, ConversationScopeKind, MemberRole};

        let mut expected = archive();
        let conversation = &mut expected.conversations[0];
        conversation.scope_kind = ConversationScopeKind::Local as i32;
        conversation.federation_id.clear();
        conversation.member_ptids = vec!["ptid:alice".to_string()];
        conversation.member_roles =
            std::collections::BTreeMap::from([("ptid:alice".to_string(), MemberRole::Member as i32)]);
        expected.messages[0].sender_ptid = "ptid:alice".to_string();
        expected.messages[0].sender_device_id = "alice-device".to_string();

        let encoded = encode_recovery_revision(
            &TestKdf, PHRASE, "saved-messages-1", "alice-device", 10, 1, &expected,
        )
        .unwrap();
        let restored = decode_recovery_revision(
            &TestKdf, PHRASE, "ptid:alice", "saved-messages-1", &encoded.bytes, &encoded.sha256,
        )
        .unwrap();
        assert_eq!(restored.archive, expected);

        let mut foreign_archive = expected.clone();
        foreign_archive.ptid = "ptid:bob".to_string();
        assert!(validate_archive(&foreign_archive).is_err());

        let mut different_owner = expected.clone();
        different_owner.conversations[0].owner_ptid = "ptid:bob".to_string();
        assert!(validate_archive(&different_owner).is_err());

        let mut federated = expected;
        federated.conversations[0].scope_kind = ConversationScopeKind::Federation as i32;
        federated.conversations[0].federation_id = "federation-1".to_string();
        assert!(validate_archive(&federated).is_err());
        federated.conversations[0].kind = ConversationKind::Group as i32;
        assert!(validate_archive(&federated).is_err());
    }

    #[test]
    fn recovery_archive_rejects_conversation_projection_without_required_fields() {
        let mut value = serde_json::to_value(archive()).unwrap();
        value["conversations"][0]
            .as_object_mut()
            .unwrap()
            .remove("federation_id");
        assert!(serde_json::from_value::<MessagingRecoveryArchive>(value).is_err());

        let mut invalid = archive();
        invalid.conversations[0].member_roles.clear();
        assert!(validate_archive(&invalid).is_err());
    }

    #[test]
    fn redacted_history_requires_a_tombstone_and_contains_no_plaintext() {
        let mut redacted = archive();
        redacted.messages[0].plaintext.clear();
        redacted.messages[0].retracted = true;
        redacted.redaction_tombstones = vec![RecoveryMessageRedactionTombstone {
            conversation_id: "conversation-1".to_string(),
            message_id: "message-1".to_string(),
            kind: "retracted".to_string(),
            authority_sequence: 8,
            authority_event_hash: vec![8; 32],
            applied_at_unix_ms: 20,
        }];
        redacted.authority_heads[0] = RecoveryAuthorityHead {
            conversation_id: "conversation-1".to_string(),
            event_sequence: 8,
            event_hash: vec![8; 32],
            updated_at_unix_ms: 20,
        };
        assert!(validate_archive(&redacted).is_ok());

        redacted.messages[0].plaintext = "must not survive".to_string();
        assert!(validate_archive(&redacted).is_err());
        redacted.messages[0].plaintext.clear();
        redacted.redaction_tombstones.clear();
        assert!(validate_archive(&redacted).is_err());
    }

    #[test]
    fn edit_metadata_is_complete_and_cannot_leak_through_retracted_history() {
        let mut edited = archive();
        edited.messages[0].edited_text = Some("edited body".into());
        assert!(validate_archive(&edited).is_err());
        edited.messages[0].edited_at_unix_ms = Some(20);
        assert!(validate_archive(&edited).is_ok());
        edited.messages[0].edited_at_unix_ms = Some(0);
        assert!(validate_archive(&edited).is_err());
        edited.messages[0].edited_at_unix_ms = Some(20);
        edited.messages[0].plaintext.clear();
        edited.messages[0].retracted = true;
        edited.redaction_tombstones.push(RecoveryMessageRedactionTombstone {
            conversation_id: "conversation-1".into(),
            message_id: "message-1".into(),
            kind: "retracted".into(),
            authority_sequence: 7,
            authority_event_hash: vec![7; 32],
            applied_at_unix_ms: 20,
        });
        assert!(validate_archive(&edited).is_err());
        edited.messages[0].edited_text = None;
        edited.messages[0].edited_at_unix_ms = None;
        assert!(validate_archive(&edited).is_ok());
        edited.messages[0].reply_to_message_id = Some(" ".into());
        assert!(validate_archive(&edited).is_err());
    }

    #[test]
    fn actor_hidden_history_cannot_remain_in_the_archive() {
        let mut hidden = archive();
        hidden.redaction_tombstones = vec![RecoveryMessageRedactionTombstone {
            conversation_id: "conversation-1".to_string(),
            message_id: "message-1".to_string(),
            kind: "hidden_for_actor".to_string(),
            authority_sequence: 8,
            authority_event_hash: vec![8; 32],
            applied_at_unix_ms: 20,
        }];
        hidden.authority_heads[0] = RecoveryAuthorityHead {
            conversation_id: "conversation-1".to_string(),
            event_sequence: 8,
            event_hash: vec![8; 32],
            updated_at_unix_ms: 20,
        };

        assert!(validate_archive(&hidden).is_err());
        hidden.messages.clear();
        hidden.attachments.clear();
        assert!(validate_archive(&hidden).is_ok());
    }

    #[test]
    fn wrong_phrase_fails_closed() {
        let encoded = encode_recovery_revision(
            &TestKdf,
            PHRASE,
            "revision-1",
            "alice-device",
            10,
            1,
            &archive(),
        )
        .unwrap();
        let wrong = "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful";
        assert!(decode_recovery_revision(
            &TestKdf,
            wrong,
            "ptid:alice",
            "revision-1",
            &encoded.bytes,
            &encoded.sha256,
        )
        .is_err());
    }

    #[test]
    fn corruption_fails_closed() {
        let encoded = encode_recovery_revision(
            &TestKdf,
            PHRASE,
            "revision-1",
            "alice-device",
            10,
            1,
            &archive(),
        )
        .unwrap();
        let mut corrupted = encoded.bytes.clone();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 1;
        assert!(decode_recovery_revision(
            &TestKdf,
            PHRASE,
            "ptid:alice",
            "revision-1",
            &corrupted,
            &encoded.sha256,
        )
        .is_err());
    }
}
