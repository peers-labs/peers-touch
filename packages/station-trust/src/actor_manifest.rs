use libp2p_identity::ed25519::PublicKey;
use prost::Message;
use prost_types::Timestamp;

pub mod proto {
    include!(concat!(env!("OUT_DIR"), "/peers_touch.model.actor.v1.rs"));
}

use proto::{ActorEndpointManifest, ActorEndpointManifestSigningInput};

const INVALID_PROOF: &str = "ACTOR_IDENTITY_INVALID_PROOF";

/// Extract the Actor root from the original Identity-owner manifest. The caller
/// resolves and pins the authorized Home Station key independently of the
/// manifest, then retains the verified Actor root in its native store.
pub fn verify_actor_identity_manifest(
    manifest: &ActorEndpointManifest,
    trusted_key_id: &str,
    trusted_public_key: &[u8; 32],
    actor: &str,
    now_ms: i64,
) -> Result<Vec<u8>, String> {
    let owner = manifest.actor.as_ref().ok_or(INVALID_PROOF)?;
    let issued = timestamp_ms(manifest.issued_at.as_ref().ok_or(INVALID_PROOF)?)?;
    let expires = timestamp_ms(manifest.expires_at.as_ref().ok_or(INVALID_PROOF)?)?;
    if manifest.encoded_len() > crate::MAX_SIGNED_CONTROL_BYTES
        || manifest.active_endpoints.len() > 256
        || manifest.format_version != 1
        || manifest.manifest_id.trim().is_empty()
        || actor.is_empty()
        || owner.ptid != actor
        || manifest.home_station_peer_id.trim().is_empty()
        || manifest.directory_version == 0
        || manifest.actor_profile_version == 0
        || manifest.actor_identity_public_key.len() != 32
        || manifest.signing_key_id != trusted_key_id
        || expires <= issued
        || expires.saturating_sub(issued) > 3_600_000
        || expires <= now_ms
        || issued > now_ms.saturating_add(crate::CLOCK_SKEW_MS)
        || manifest.active_endpoints.is_empty()
    {
        return Err(INVALID_PROOF.into());
    }
    let mut previous = "";
    for entry in &manifest.active_endpoints {
        let endpoint = entry.endpoint.as_ref().ok_or(INVALID_PROOF)?;
        if endpoint.actor.as_ref() != Some(owner)
            || endpoint.device_id.trim().is_empty()
            || endpoint.device_id.trim() != endpoint.device_id
            || entry.signing_key_id.trim().is_empty()
            || entry.public_material_sha256.is_empty()
            || (!previous.is_empty() && previous >= endpoint.device_id.as_str())
            || entry.public_material_sha256.iter().any(|hash| hash.len() != 32)
            || entry.public_material_sha256.windows(2).any(|pair| pair[0] >= pair[1])
        {
            return Err(INVALID_PROOF.into());
        }
        previous = &endpoint.device_id;
    }
    let input = ActorEndpointManifestSigningInput {
        format_version: manifest.format_version,
        manifest_id: manifest.manifest_id.clone(),
        actor: manifest.actor.clone(),
        home_station_peer_id: manifest.home_station_peer_id.clone(),
        directory_version: manifest.directory_version,
        active_endpoints: manifest.active_endpoints.clone(),
        issued_at: manifest.issued_at,
        expires_at: manifest.expires_at,
        signing_key_id: manifest.signing_key_id.clone(),
        actor_identity_public_key: manifest.actor_identity_public_key.clone(),
        actor_profile_version: manifest.actor_profile_version,
    };
    let key = PublicKey::try_from_bytes(trusted_public_key).map_err(|_| INVALID_PROOF)?;
    if !key.verify(&input.encode_to_vec(), &manifest.station_signature) {
        return Err(INVALID_PROOF.into());
    }
    Ok(manifest.actor_identity_public_key.clone())
}

fn timestamp_ms(time: &Timestamp) -> Result<i64, &'static str> {
    if !(0..1_000_000_000).contains(&time.nanos) {
        return Err(INVALID_PROOF);
    }
    time.seconds
        .checked_mul(1_000)
        .and_then(|seconds| seconds.checked_add(i64::from(time.nanos / 1_000_000)))
        .ok_or(INVALID_PROOF)
}

#[cfg(test)]
mod tests {
    use super::*;
    use libp2p_identity::Keypair;
    use proto::{ActorDeviceRef, ActorEndpointManifestEntry, ActorRef};

    #[test]
    fn actor_root_requires_an_exact_station_signed_manifest() {
        let key = Keypair::ed25519_from_bytes([1; 32]).unwrap();
        let public_key = key.public().try_into_ed25519().unwrap().to_bytes();
        let actor = ActorRef { ptid: "ptid:alice".into(), ..Default::default() };
        let input = ActorEndpointManifestSigningInput {
            format_version: 1,
            manifest_id: "revision-1".into(),
            actor: Some(actor.clone()),
            home_station_peer_id: "station-a".into(),
            directory_version: 1,
            active_endpoints: vec![ActorEndpointManifestEntry {
                endpoint: Some(ActorDeviceRef {
                    actor: Some(actor),
                    device_id: "device-a".into(),
                    ..Default::default()
                }),
                signing_key_id: "device-key-a".into(),
                public_material_sha256: vec![vec![7; 32]],
            }],
            issued_at: Some(Timestamp { seconds: 100, nanos: 0 }),
            expires_at: Some(Timestamp { seconds: 200, nanos: 0 }),
            signing_key_id: "station-key-a".into(),
            actor_identity_public_key: vec![3; 32],
            actor_profile_version: 1,
        };
        let signature = key.sign(&input.encode_to_vec()).unwrap();
        let mut manifest = ActorEndpointManifest {
            format_version: input.format_version,
            manifest_id: input.manifest_id,
            actor: input.actor,
            home_station_peer_id: input.home_station_peer_id,
            directory_version: input.directory_version,
            active_endpoints: input.active_endpoints,
            issued_at: input.issued_at,
            expires_at: input.expires_at,
            signing_key_id: input.signing_key_id,
            actor_identity_public_key: input.actor_identity_public_key,
            actor_profile_version: input.actor_profile_version,
            station_signature: signature,
        };
        let verify = |manifest: &ActorEndpointManifest, actor, now| {
            verify_actor_identity_manifest(manifest, "station-key-a", &public_key, actor, now)
        };
        assert_eq!(verify(&manifest, "ptid:alice", 150_000), Ok(vec![3; 32]));
        assert_eq!(verify(&manifest, "ptid:bob", 150_000), Err(INVALID_PROOF.into()));
        assert_eq!(verify(&manifest, "ptid:alice", 200_000), Err(INVALID_PROOF.into()));
        manifest.actor_identity_public_key[0] = 4;
        assert_eq!(verify(&manifest, "ptid:alice", 150_000), Err(INVALID_PROOF.into()));
    }
}
