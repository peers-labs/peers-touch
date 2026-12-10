use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

/// Reject low-order inputs before their shared secret can enter any KDF.
pub(super) fn agree(
    secret: &StaticSecret,
    public: &PublicKey,
) -> Result<Zeroizing<[u8; 32]>, &'static str> {
    let shared = secret.diffie_hellman(public);
    if !shared.was_contributory() {
        return Err("non-contributory X25519 public key");
    }
    Ok(Zeroizing::new(shared.to_bytes()))
}
