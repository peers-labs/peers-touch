use argon2::{Algorithm, Argon2, Params, Version};
use bip39::{Language, Mnemonic};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::codec::RecoveryKdf;

const MEMORY_COST_KIB: u32 = 65_536;
const TIME_COST: u32 = 3;
const PARALLELISM: u32 = 1;
const KEY_BYTES: usize = 32;
const SALT_BYTES: usize = 16;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoveryKdfParameters {
    salt: Vec<u8>,
    memory_cost_kib: u32,
    time_cost: u32,
    parallelism: u32,
    output_length: u32,
}

pub struct CanonicalRecoveryKdf;

pub fn generate_recovery_phrase() -> Result<Zeroizing<String>, String> {
    let mut entropy = Zeroizing::new([0_u8; KEY_BYTES]);
    OsRng
        .try_fill_bytes(entropy.as_mut())
        .map_err(|error| error.to_string())?;
    Mnemonic::from_entropy_in(Language::English, entropy.as_slice())
        .map(|mnemonic| Zeroizing::new(mnemonic.to_string()))
        .map_err(|error| error.to_string())
}

pub fn validate_recovery_phrase(phrase: &str) -> Result<(), String> {
    let word_count = phrase.split_whitespace().count();
    if word_count != 24 {
        return Err(format!("expected 24 recovery words, got {word_count}"));
    }
    Mnemonic::parse_in(Language::English, phrase)
        .map(|_| ())
        .map_err(|_| "invalid recovery mnemonic".to_string())
}

impl RecoveryKdf for CanonicalRecoveryKdf {
    type Params = RecoveryKdfParameters;

    fn default_params(&self) -> Self::Params {
        let mut salt = vec![0; SALT_BYTES];
        OsRng.fill_bytes(&mut salt);
        RecoveryKdfParameters {
            salt,
            memory_cost_kib: MEMORY_COST_KIB,
            time_cost: TIME_COST,
            parallelism: PARALLELISM,
            output_length: KEY_BYTES as u32,
        }
    }

    fn derive_key(&self, phrase: &[u8], params: &Self::Params) -> Result<[u8; 32], String> {
        if params.salt.len() != SALT_BYTES
            || params.memory_cost_kib != MEMORY_COST_KIB
            || params.time_cost != TIME_COST
            || params.parallelism != PARALLELISM
            || params.output_length != KEY_BYTES as u32
        {
            return Err("unsupported messaging recovery KDF parameters".to_string());
        }
        let config = Params::new(
            params.memory_cost_kib,
            params.time_cost,
            params.parallelism,
            Some(params.output_length as usize),
        )
        .map_err(|error| error.to_string())?;
        let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, config);
        let mut key = [0; KEY_BYTES];
        argon2
            .hash_password_into(phrase, &params.salt, &mut key)
            .map_err(|error| error.to_string())?;
        Ok(key)
    }

    fn validate_mnemonic(&self, phrase: &str) -> Result<(), String> {
        validate_recovery_phrase(phrase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_parameters_outside_the_archive_contract() {
        let mut parameters = CanonicalRecoveryKdf.default_params();
        parameters.time_cost += 1;
        assert!(CanonicalRecoveryKdf
            .derive_key(b"fixture", &parameters)
            .is_err());
    }
}
