// Compile the actual host adapters against the shared public crypto API.
// This source harness does not launch Tauri or claim native product proof.
#[path = "../../../apps/desktop/src-tauri/src/domain/crypto/error.rs"]
#[allow(dead_code)]
mod error;
#[path = "../../../apps/desktop/src-tauri/src/domain/crypto/double_ratchet.rs"]
mod double_ratchet;

#[test]
fn desktop_rejects_invalid_dh_as_malformed_peer_material() {
    let mut session = double_ratchet::init_initiator("host-boundary", &[7; 32], [0; 32]);
    let result = double_ratchet::encrypt(&mut session, b"reject", b"");
    assert!(matches!(
        result,
        Err(error::CryptoError::RatchetBadWireFormat(_))
    ));
    assert_eq!(session.n_send, 0);
    assert!(session.send_chain_key.is_none());
}
