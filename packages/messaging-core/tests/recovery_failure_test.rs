use messaging_core::{
    crypto::identity::IdentityKeyPair,
    recovery::{
        decode_recovery_revision, encode_recovery_revision, generate_recovery_phrase,
        CanonicalRecoveryKdf, MessagingRecoveryArchive,
    },
};
use sha2::{Digest, Sha256};

#[test]
fn recovery_failure_real_argon2_archive_preserves_identity_and_rejects_wrong_bindings() {
    let phrase = generate_recovery_phrase().unwrap();
    let other_phrase = generate_recovery_phrase().unwrap();
    let original = IdentityKeyPair::generate();
    let public = original.verifying_key().to_bytes();
    let archive = MessagingRecoveryArchive {
        ptid: "ptid:alice".into(),
        actor_identity_seed: original.seed_bytes(),
        actor_profile_version: 1,
        conversations: vec![],
        messages: vec![],
        retention_floors: vec![],
        authority_heads: vec![],
        redaction_tombstones: vec![],
        attachments: vec![],
        trust: vec![],
    };
    let encoded = encode_recovery_revision(
        &CanonicalRecoveryKdf,
        &phrase,
        "revision",
        "new-device",
        1000,
        4,
        &archive,
    )
    .unwrap();
    let decode = |phrase: &str, actor: &str, revision: &str, bytes: &[u8], hash: &[u8]| {
        decode_recovery_revision(&CanonicalRecoveryKdf, phrase, actor, revision, bytes, hash)
    };
    assert!(decode(
        &other_phrase,
        "ptid:alice",
        "revision",
        &encoded.bytes,
        &encoded.sha256
    )
    .is_err());
    assert!(decode(
        &phrase,
        "ptid:bob",
        "revision",
        &encoded.bytes,
        &encoded.sha256
    )
    .is_err());
    assert!(decode(
        &phrase,
        "ptid:alice",
        "other-revision",
        &encoded.bytes,
        &encoded.sha256
    )
    .is_err());
    let mut envelope: serde_json::Value = serde_json::from_slice(&encoded.bytes).unwrap();
    envelope["recovery_epoch"] = serde_json::json!(5);
    let corrupt = serde_json::to_vec(&envelope).unwrap();
    assert!(decode(
        &phrase,
        "ptid:alice",
        "revision",
        &corrupt,
        &Sha256::digest(&corrupt)
    )
    .is_err());
    envelope.as_object_mut().unwrap().remove("recovery_epoch");
    let missing = serde_json::to_vec(&envelope).unwrap();
    assert!(decode(
        &phrase,
        "ptid:alice",
        "revision",
        &missing,
        &Sha256::digest(&missing)
    )
    .is_err());

    let decoded = decode(
        &phrase,
        "ptid:alice",
        "revision",
        &encoded.bytes,
        &encoded.sha256,
    )
    .unwrap();
    assert_eq!(decoded.recovery_epoch, 4);
    let restored = IdentityKeyPair::from_seed(&decoded.archive.actor_identity_seed);
    assert_eq!(restored.verifying_key().to_bytes(), public);
    assert_eq!(original.verifying_key().to_bytes(), public);
    assert!(!format!("{decoded:?}").contains(&format!("{:?}", original.seed_bytes())));
}
