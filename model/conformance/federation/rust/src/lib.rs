// Governance contracts are compiled only in this conformance harness. They do
// not introduce Federation governance into the production Messaging Core.
#[cfg(test)]
mod tests {
    use base64::Engine;
    use ed25519_dalek::{Signature, VerifyingKey};
    use prost::Message;
    use serde::Deserialize;
    use sha2::{Digest, Sha256};

    #[allow(dead_code)]
    mod pb {
        include!(concat!(
            env!("OUT_DIR"),
            "/peers_touch.model.federation.v1.rs"
        ));
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        public_key_hex: String,
        vectors: Vec<Vector>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Vector {
        name: String,
        #[serde(rename = "type")]
        message_type: String,
        wire_hex: String,
        sha256: String,
        signature_hex: String,
        json: serde_json::Value,
    }

    fn roundtrip<M: Message + Default>(wire: &[u8]) -> Vec<u8> {
        M::decode(wire)
            .expect("decode canonical proto")
            .encode_to_vec()
    }

    #[test]
    fn canonical_conformance() {
        let fixture: Fixture = serde_json::from_str(include_str!("../../vectors.json")).unwrap();
        let key_bytes: [u8; 32] = hex::decode(fixture.public_key_hex)
            .unwrap()
            .try_into()
            .unwrap();
        let key = VerifyingKey::from_bytes(&key_bytes).unwrap();
        for vector in fixture.vectors {
            let wire = hex::decode(&vector.wire_hex).unwrap();
            let string = |field: &str| vector.json[field].as_str().unwrap().to_owned();
            let integer =
                |field: &str| vector.json[field].as_str().unwrap().parse::<u64>().unwrap();
            let bytes = |field: &str| {
                base64::engine::general_purpose::STANDARD
                    .decode(string(field))
                    .unwrap()
            };
            let encoded = match vector.message_type.as_str() {
                "EventHashInput" => pb::EventHashInput {
                    federation_id: string("federationId"),
                    seq: integer("seq"),
                    prev_hash: bytes("prevHash"),
                    event_type_name: string("eventTypeName"),
                    payload_hash: bytes("payloadHash"),
                }
                .encode_to_vec(),
                "ActorSignatureInput" => pb::ActorSignatureInput {
                    federation_id: string("federationId"),
                    actor_ptid: string("actorPtid"),
                    actor_federated_handle: string("actorFederatedHandle"),
                    event_type_name: string("eventTypeName"),
                    payload_hash: bytes("payloadHash"),
                    timestamp_unix_ms: integer("timestampUnixMs").try_into().unwrap(),
                }
                .encode_to_vec(),
                "StationSignatureInput" => pb::StationSignatureInput {
                    federation_id: string("federationId"),
                    station_peer_id: string("stationPeerId"),
                    event_type_name: string("eventTypeName"),
                    payload_hash: bytes("payloadHash"),
                    seq: integer("seq"),
                    prev_hash: bytes("prevHash"),
                    event_hash: bytes("eventHash"),
                }
                .encode_to_vec(),
                "SequencerSignatureInput" => pb::SequencerSignatureInput {
                    federation_id: string("federationId"),
                    seq: integer("seq"),
                    event_hash: bytes("eventHash"),
                }
                .encode_to_vec(),
                "StationLeftPayload" => pb::StationLeftPayload {
                    leaving_station_peer_id: string("leavingStationPeerId"),
                    leaving_actor_ptid: string("leavingActorPtid"),
                    leaving_actor_federated_handle: string("leavingActorFederatedHandle"),
                    reason: string("reason"),
                }
                .encode_to_vec(),
                "SequencerChangedPayload" => pb::SequencerChangedPayload {
                    old_sequencer_station_peer_id: string("oldSequencerStationPeerId"),
                    new_sequencer_station_peer_id: string("newSequencerStationPeerId"),
                    reason: string("reason"),
                    initiated_by_actor_ptid: string("initiatedByActorPtid"),
                    initiated_by_actor_federated_handle: string("initiatedByActorFederatedHandle"),
                    new_sequencer_station_public_key: bytes("newSequencerStationPublicKey"),
                    new_actor_ptid: string("newActorPtid"),
                    new_actor_federated_handle: string("newActorFederatedHandle"),
                    new_actor_signing_public_key: bytes("newActorSigningPublicKey"),
                }
                .encode_to_vec(),
                other => panic!("unsupported fixture: {other}"),
            };
            assert_eq!(encoded, wire, "{} logical message encoding", vector.name);
            let canonical = match vector.message_type.as_str() {
                "EventHashInput" => roundtrip::<pb::EventHashInput>(&wire),
                "ActorSignatureInput" => roundtrip::<pb::ActorSignatureInput>(&wire),
                "StationSignatureInput" => roundtrip::<pb::StationSignatureInput>(&wire),
                "SequencerSignatureInput" => roundtrip::<pb::SequencerSignatureInput>(&wire),
                "StationLeftPayload" => roundtrip::<pb::StationLeftPayload>(&wire),
                "SequencerChangedPayload" => roundtrip::<pb::SequencerChangedPayload>(&wire),
                other => panic!("unsupported fixture: {other}"),
            };
            assert_eq!(canonical, wire, "{}", vector.name);
            assert_eq!(
                hex::encode(Sha256::digest(&canonical)),
                vector.sha256,
                "{}",
                vector.name
            );
            let signature =
                Signature::from_slice(&hex::decode(vector.signature_hex).unwrap()).unwrap();
            key.verify_strict(&canonical, &signature)
                .expect(&vector.name);
        }
    }
}
