//! Recovery phrase generation.
//!
//! The recovery secret is a BIP39 24-word mnemonic (256 bits of entropy).
//! It is used only to derive the backup key and is never persisted.

use zeroize::Zeroizing;

use super::error::CryptoError;

// ---------------------------------------------------------------------------
// Mnemonic generation
// ---------------------------------------------------------------------------

/// Generate a new 24-word BIP39 mnemonic (256 bits of entropy).
pub fn generate_recovery_mnemonic() -> Result<Zeroizing<String>, CryptoError> {
    messaging_core::recovery::generate_recovery_phrase().map_err(CryptoError::InternalError)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generate_valid_mnemonic() {
        let mnemonic = generate_recovery_mnemonic().expect("generate");
        let words: Vec<&str> = mnemonic.split_whitespace().collect();
        assert_eq!(words.len(), 24);
        messaging_core::recovery::validate_recovery_phrase(&mnemonic).expect("should be valid");
    }
}
