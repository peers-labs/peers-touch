use messaging_core::crypto::{
    double_ratchet::{self as dr, DrError, DrSessionState},
    identity::{IdentityKeyPair, X25519KeyPair},
    x3dh::{x3dh_receiver, x3dh_sender, PreKeyBundle, X3dhReceiverInput},
};

fn pair() -> (DrSessionState, DrSessionState) {
    let bob_key = X25519KeyPair::generate();
    (
        dr::init_initiator("failure-session", &[7; 32], bob_key.public_bytes()),
        dr::init_responder("failure-session", &[7; 32], bob_key.private_bytes()),
    )
}

fn unchanged(actual: &DrSessionState, before: &DrSessionState) {
    // Do not expose any key bytes even in an assertion failure.
    assert!(
        actual.session_id == before.session_id
            && actual.root_key == before.root_key
            && actual.self_priv == before.self_priv
            && actual.self_pub == before.self_pub
            && actual.peer_pub == before.peer_pub
            && actual.send_chain_key == before.send_chain_key
            && actual.recv_chain_key == before.recv_chain_key
            && actual.n_send == before.n_send
            && actual.n_recv == before.n_recv
            && actual.n_prev == before.n_prev
    );
}

#[test]
fn ratchet_failure_authenticates_every_header_field_and_context() {
    let (mut alice, bob) = pair();
    let wire = dr::encrypt(&mut alice, b"authentic", b"endpoint-pair").unwrap();
    let before = bob.clone();
    for field in 0..7 {
        let mut tampered = wire.clone();
        match field {
            0 => tampered.version -= 1,
            1 => tampered.sender_dh[0] ^= 1,
            2 => tampered.n_send += 1,
            3 => tampered.n_prev += 1,
            4 => tampered.nonce[0] ^= 1,
            5 => tampered.ciphertext[0] ^= 1,
            _ => {}
        }
        let aad = if field == 6 {
            b"wrong-context".as_slice()
        } else {
            b"endpoint-pair"
        };
        assert!(dr::decrypt(&bob, &tampered, &[], aad).is_err());
        unchanged(&bob, &before);
    }
    assert_eq!(
        dr::decrypt(&bob, &wire, &[], b"endpoint-pair")
            .unwrap()
            .plaintext,
        b"authentic"
    );
}

#[test]
fn ratchet_failure_does_not_consume_skipped_keys_and_replay_is_rejected() {
    let (mut alice, bob) = pair();
    let first = dr::encrypt(&mut alice, b"first", b"").unwrap();
    let second = dr::encrypt(&mut alice, b"second", b"").unwrap();
    let third = dr::encrypt(&mut alice, b"third", b"").unwrap();
    let advanced = dr::decrypt(&bob, &third, &[], b"").unwrap();
    let mut forged = first.clone();
    forged.n_prev += 1;
    assert!(matches!(
        dr::decrypt(
            &advanced.advanced_state,
            &forged,
            &advanced.new_skipped,
            b""
        ),
        Err(DrError::AeadFailure)
    ));
    let accepted =
        dr::decrypt(&advanced.advanced_state, &first, &advanced.new_skipped, b"").unwrap();
    assert_eq!(accepted.plaintext, b"first");
    let (dh, counter) = accepted.consumed_skipped.unwrap();
    let remaining: Vec<_> = advanced
        .new_skipped
        .into_iter()
        .filter(|key| key.peer_pub != dh || key.counter != counter)
        .collect();
    assert!(dr::decrypt(&accepted.advanced_state, &first, &remaining, b"").is_err());
    assert_eq!(
        dr::decrypt(&accepted.advanced_state, &second, &remaining, b"")
            .unwrap()
            .plaintext,
        b"second"
    );
}

#[test]
fn ratchet_failure_counter_overflow_keeps_the_send_chain() {
    let (mut alice, _) = pair();
    dr::encrypt(&mut alice, b"establish", b"").unwrap();
    alice.n_send = u32::MAX;
    let before = alice.clone();
    assert!(dr::encrypt(&mut alice, b"overflow", b"").is_err());
    unchanged(&alice, &before);
}

#[test]
fn ratchet_failure_rejects_noncontributory_dh_without_poisoning_session() {
    let bob_key = X25519KeyPair::generate();
    for low_order in [[0; 32], {
        let mut one = [0; 32];
        one[0] = 1;
        one
    }] {
        let mut invalid = dr::init_initiator("invalid", &[7; 32], low_order);
        let before = invalid.clone();
        assert!(matches!(
            dr::encrypt(&mut invalid, b"message", b""),
            Err(DrError::InvalidDh)
        ));
        unchanged(&invalid, &before);

        let mut alice = dr::init_initiator("valid", &[7; 32], bob_key.public_bytes());
        let bob = dr::init_responder("valid", &[7; 32], bob_key.private_bytes());
        let wire = dr::encrypt(&mut alice, b"valid", b"").unwrap();
        let mut forged = wire.clone();
        forged.sender_dh = low_order;
        assert!(matches!(
            dr::decrypt(&bob, &forged, &[], b""),
            Err(DrError::InvalidDh)
        ));
        assert_eq!(
            dr::decrypt(&bob, &wire, &[], b"").unwrap().plaintext,
            b"valid"
        );
    }
}

#[test]
fn ratchet_failure_x3dh_rejects_signed_low_order_keys_and_opk_mismatch() {
    let alice = IdentityKeyPair::generate();
    let bob = IdentityKeyPair::generate();
    let spk = X25519KeyPair::generate();
    let mut bundle = PreKeyBundle {
        ik_pub: bob.verifying_key().to_bytes(),
        spk_pub: [0; 32],
        spk_sig: bob.sign(&[0; 32]).to_bytes().to_vec(),
        spk_id: 1,
        opk_pub: None,
        opk_id: None,
    };
    assert!(x3dh_sender(&alice, &bundle).is_err());
    bundle.spk_pub = spk.public_bytes();
    bundle.spk_sig = bob.sign(&bundle.spk_pub).to_bytes().to_vec();
    bundle.opk_pub = Some([0; 32]);
    bundle.opk_id = Some(2);
    assert!(x3dh_sender(&alice, &bundle).is_err());
    bundle.opk_id = None;
    assert!(x3dh_sender(&alice, &bundle).is_err());
    let input = X3dhReceiverInput {
        sender_ik_pub: alice.verifying_key().to_bytes(),
        sender_ephemeral_pub: [0; 32],
        spk_id: 1,
        opk_id: None,
    };
    assert!(x3dh_receiver(&bob, &spk, None, &input).is_err());
}

#[test]
fn ratchet_failure_x3dh_result_debug_redacts_secret() {
    let alice = IdentityKeyPair::generate();
    let bob = IdentityKeyPair::generate();
    let spk = X25519KeyPair::generate();
    let result = x3dh_sender(
        &alice,
        &PreKeyBundle {
            ik_pub: bob.verifying_key().to_bytes(),
            spk_pub: spk.public_bytes(),
            spk_sig: bob.sign(&spk.public_bytes()).to_bytes().to_vec(),
            spk_id: 1,
            opk_pub: None,
            opk_id: None,
        },
    )
    .unwrap();
    assert!(format!("{result:?}").contains("[REDACTED]"));
    assert!(!format!("{result:?}").contains(&format!("{:?}", result.shared_secret)));
}
