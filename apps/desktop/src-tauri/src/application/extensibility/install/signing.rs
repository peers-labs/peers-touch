//! Ed25519 manifest signature verification and pinned trust anchors (UEA-B).
//!
//! A signed package ships a detached `plugin.sig.json` next to `plugin.json`:
//!
//! ```json
//! { "keyId": "peers-official-2026-1", "signature": "<base64 ed25519>" }
//! ```
//!
//! The signature is over a domain-separated prefix followed by the **exact
//! `plugin.json` bytes** as shipped, so re-serialisation cannot change what is
//! attested. Verification reuses the same Ed25519 scheme as the skills-market
//! catalog envelope; trust roots are pinned out-of-band in a [`TrustAnchorSet`]
//! (provisioned by the official/operator channel, e.g. a managed
//! `trust-anchors.json`), never derived from the manifest's self-asserted
//! `trustLevel`.
//!
//! Policy:
//!
//! * [`SignaturePolicy::Optional`] (default): an unsigned manifest installs at
//!   the conservative unknown tier (fail-closed L3 at policy time). A present
//!   signature **must** verify against a pinned anchor or install is rejected —
//!   a claimed-but-untrusted signature is never silently ignored.
//! * [`SignaturePolicy::Required`]: every install must carry a verifiable
//!   signature (used for managed/distribution sources).
//!
//! The production official key distribution is a separate provisioning decision
//! and is intentionally not hard-coded here; an empty anchor set keeps local and
//! migration installs working while still rejecting any signature that cannot
//! be matched to a pinned root.

use std::collections::HashMap;
use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

use super::error::InstallError;

/// Detached signature sidecar file name inside a plugin revision.
pub const SIGNATURE_FILE: &str = "plugin.sig.json";

/// Domain separation prefix for plugin-manifest signatures.
const SIGNATURE_DOMAIN: &[u8] = b"peers.plugin/v1/manifest-signature\n";

/// Verification policy for a kernel install.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SignaturePolicy {
    /// Verify a signature when present; allow unsigned packages (conservative
    /// tier). A present-but-invalid/untrusted signature is always rejected.
    #[default]
    Optional,
    /// Require a valid pinned signature for every install.
    Required,
}

/// A pinned trust root: key id, raw Ed25519 public key and the tier an
/// attestation by this key confers (0 = L0 official, 1 = L1 verified, …).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustAnchor {
    pub key_id: String,
    pub public_key: [u8; 32],
    pub trust_tier: u8,
}

/// JSON shape of the operator/official provisioned anchor document.
#[derive(Debug, Clone, Deserialize)]
pub struct TrustAnchorDocument {
    #[serde(default)]
    pub anchors: Vec<TrustAnchorEntry>,
}

/// One anchor entry in [`TrustAnchorDocument`].
#[derive(Debug, Clone, Deserialize)]
pub struct TrustAnchorEntry {
    #[serde(rename = "keyId")]
    pub key_id: String,
    #[serde(rename = "publicKeyBase64")]
    pub public_key_base64: String,
    #[serde(rename = "trustTier", default = "default_tier")]
    pub trust_tier: u8,
}

fn default_tier() -> u8 {
    1
}

/// The detached signature sidecar.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ManifestSignature {
    #[serde(rename = "keyId")]
    pub key_id: String,
    pub signature: String,
}

/// Pinned trust roots keyed by `keyId`.
#[derive(Debug, Clone, Default)]
pub struct TrustAnchorSet {
    anchors: HashMap<String, TrustAnchor>,
}

impl TrustAnchorSet {
    pub fn new(anchors: Vec<TrustAnchor>) -> Self {
        let mut map = HashMap::with_capacity(anchors.len());
        for anchor in anchors {
            map.insert(anchor.key_id.clone(), anchor);
        }
        Self { anchors: map }
    }

    /// Parse a provisioned anchor document (`{"anchors":[…]}`).
    pub fn from_document(document: &TrustAnchorDocument) -> Result<Self, InstallError> {
        let mut anchors = Vec::with_capacity(document.anchors.len());
        for entry in &document.anchors {
            if entry.key_id.trim().is_empty() {
                return Err(sig_error("trust anchor keyId must not be empty"));
            }
            let bytes = BASE64
                .decode(entry.public_key_base64.trim())
                .map_err(|error| {
                    sig_error(format!(
                        "anchor {} public key is not base64: {error}",
                        entry.key_id
                    ))
                })?;
            let public_key: [u8; 32] = bytes.try_into().map_err(|_| {
                sig_error(format!(
                    "anchor {} public key must be 32 bytes",
                    entry.key_id
                ))
            })?;
            if entry.trust_tier
                > crate::application::extensibility::install::records::TRUST_TIER_UNTRUSTED
            {
                return Err(sig_error(format!(
                    "anchor {} trustTier must be 0..=3",
                    entry.key_id
                )));
            }
            anchors.push(TrustAnchor {
                key_id: entry.key_id.clone(),
                public_key,
                trust_tier: entry.trust_tier,
            });
        }
        Ok(Self::new(anchors))
    }

    /// Parse a JSON anchor document from a string.
    pub fn from_json(json: &str) -> Result<Self, InstallError> {
        let document: TrustAnchorDocument = serde_json::from_str(json)
            .map_err(|error| sig_error(format!("invalid trust-anchor document: {error}")))?;
        Self::from_document(&document)
    }

    /// Load and parse an anchor document from disk. Missing file yields an empty
    /// set (the default local/migration posture); corrupt content is an error.
    pub fn load_from_file(path: &Path) -> Result<Self, InstallError> {
        match std::fs::read_to_string(path) {
            Ok(content) => Self::from_json(&content),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(InstallError::Io {
                detail: format!("cannot read trust anchors {}: {error}", path.display()),
            }),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.anchors.is_empty()
    }

    pub fn len(&self) -> usize {
        self.anchors.len()
    }

    /// Verify `signature` against `manifest_bytes` using the pinned anchors.
    /// Returns the matching anchor on success.
    pub fn verify(
        &self,
        manifest_bytes: &[u8],
        signature: &ManifestSignature,
    ) -> Result<TrustAnchor, InstallError> {
        let anchor = self.anchors.get(&signature.key_id).ok_or_else(|| {
            sig_error(format!(
                "signature keyId {:?} is not a pinned trust anchor",
                signature.key_id
            ))
        })?;
        let raw = BASE64
            .decode(signature.signature.trim())
            .map_err(|error| sig_error(format!("signature is not valid base64: {error}")))?;
        let signature = Signature::from_slice(&raw)
            .map_err(|error| sig_error(format!("signature is invalid: {error}")))?;
        let verifying_key = VerifyingKey::from_bytes(&anchor.public_key)
            .map_err(|error| sig_error(format!("anchor public key invalid: {error}")))?;
        let mut signed = Vec::with_capacity(SIGNATURE_DOMAIN.len() + manifest_bytes.len());
        signed.extend_from_slice(SIGNATURE_DOMAIN);
        signed.extend_from_slice(manifest_bytes);
        verifying_key
            .verify(&signed, &signature)
            .map_err(|_| sig_error("manifest signature does not match plugin.json"))?;
        Ok(anchor.clone())
    }
}

/// Verify the manifest in `plugin_dir` according to `policy`.
///
/// Returns the trust tier conferred by a valid signature (`Some(tier)`), or
/// `None` for an unsigned manifest under [`SignaturePolicy::Optional`].
pub fn verify_manifest_dir(
    plugin_dir: &Path,
    anchors: &TrustAnchorSet,
    policy: SignaturePolicy,
) -> Result<Option<u8>, InstallError> {
    let manifest_path = plugin_dir.join("plugin.json");
    let manifest_bytes = std::fs::read(&manifest_path).map_err(|error| InstallError::Io {
        detail: format!("cannot read {}: {error}", manifest_path.display()),
    })?;
    let signature_path = plugin_dir.join(SIGNATURE_FILE);
    let signature_bytes = match std::fs::read(&signature_path) {
        Ok(bytes) => Some(bytes),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => {
            return Err(InstallError::Io {
                detail: format!("cannot read {}: {error}", signature_path.display()),
            })
        }
    };

    let Some(signature_bytes) = signature_bytes else {
        return match policy {
            SignaturePolicy::Optional => Ok(None),
            SignaturePolicy::Required => Err(sig_error(
                "package is missing required plugin.sig.json signature",
            )),
        };
    };

    let signature: ManifestSignature = serde_json::from_slice(&signature_bytes)
        .map_err(|error| sig_error(format!("invalid {SIGNATURE_FILE}: {error}")))?;
    let anchor = anchors.verify(&manifest_bytes, &signature)?;
    Ok(Some(anchor.trust_tier))
}

/// Sign exact manifest bytes with a private key (used by packaging/tooling and
/// tests). The caller persists the returned [`ManifestSignature`] as
/// `plugin.sig.json`.
pub fn sign_manifest(
    signing_key: &ed25519_dalek::SigningKey,
    key_id: &str,
    manifest_bytes: &[u8],
) -> ManifestSignature {
    let mut signed = Vec::with_capacity(SIGNATURE_DOMAIN.len() + manifest_bytes.len());
    signed.extend_from_slice(SIGNATURE_DOMAIN);
    signed.extend_from_slice(manifest_bytes);
    let signature = signing_key.sign(&signed);
    ManifestSignature {
        key_id: key_id.to_string(),
        signature: BASE64.encode(signature.to_bytes()),
    }
}

fn sig_error(detail: impl Into<String>) -> InstallError {
    InstallError::SignatureInvalid {
        detail: detail.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::Signer;

    const MANIFEST: &[u8] = br#"{"schema":"peers.plugin/v1","id":"acme.demo","name":"Demo","version":"1.0.0","type":"skill"}"#;

    fn key_pair(seed: u8) -> (ed25519_dalek::SigningKey, [u8; 32]) {
        let mut bytes = [0u8; 32];
        bytes[0] = seed;
        let signing = ed25519_dalek::SigningKey::from_bytes(&bytes);
        let public = signing.verifying_key().to_bytes();
        (signing, public)
    }

    fn anchors_with(public: [u8; 32], tier: u8) -> TrustAnchorSet {
        TrustAnchorSet::new(vec![TrustAnchor {
            key_id: "k1".into(),
            public_key: public,
            trust_tier: tier,
        }])
    }

    #[test]
    fn valid_signature_promotes_anchor_tier() {
        let (signing, public) = key_pair(7);
        let anchors = anchors_with(public, 1);
        let sig = sign_manifest(&signing, "k1", MANIFEST);
        let tier = anchors.verify(MANIFEST, &sig).unwrap().trust_tier;
        assert_eq!(tier, 1);
    }

    /// Cross-tool contract vector: the anchor document and `plugin.sig.json`
    /// below were produced by the `examples/trust_anchor` operational tool
    /// from a fixed 32-byte seed (0x5a repeated) over the exact MANIFEST
    /// bytes. The kernel verifier must accept that tool output unchanged; this
    /// guards the shared domain-separation prefix and base64 wire format.
    #[test]
    fn trust_anchor_example_tool_output_verifies_in_kernel() {
        let anchor_doc = r#"{
  "anchors": [
    {
      "keyId": "peers-official-vector",
      "publicKeyBase64": "DXVQdU4IAKXSN+71gmA1dmubPloVhoqUCrKJlYeI47A=",
      "trustTier": 0
    }
  ]
}"#;
        let anchors = TrustAnchorSet::from_json(anchor_doc).expect("tool anchor document parses");
        let sidecar: ManifestSignature = serde_json::from_str(
            r#"{
  "keyId": "peers-official-vector",
  "signature": "OeBVECnbpdkLai0TV9NOJ4AU4UzM+MKCtBTCWVKF6v+4LDVuoJzCZszipVuxARS0VFnPtWsa0oR8R/qJVgFzAQ=="
}"#,
        )
        .expect("tool sidecar parses");
        let anchor = anchors.verify(MANIFEST, &sidecar).expect("tool signature verifies");
        assert_eq!(anchor.key_id, "peers-official-vector");
        assert_eq!(anchor.trust_tier, 0);
    }

    #[test]
    fn tampered_manifest_rejected() {
        let (signing, public) = key_pair(7);
        let anchors = anchors_with(public, 1);
        let sig = sign_manifest(&signing, "k1", MANIFEST);
        let mut tampered = MANIFEST.to_vec();
        tampered.push(b' ');
        let error = anchors.verify(&tampered, &sig).unwrap_err();
        assert_eq!(error.kind(), "signature_invalid");
    }

    #[test]
    fn wrong_key_rejected() {
        let (signing, _) = key_pair(7);
        let (_, other_public) = key_pair(9);
        let anchors = anchors_with(other_public, 1);
        let sig = sign_manifest(&signing, "k1", MANIFEST);
        assert!(anchors.verify(MANIFEST, &sig).is_err());
    }

    #[test]
    fn unknown_key_id_rejected_even_with_empty_anchors() {
        let (signing, _) = key_pair(7);
        let sig = sign_manifest(&signing, "ghost", MANIFEST);
        let anchors = TrustAnchorSet::default();
        let error = anchors.verify(MANIFEST, &sig).unwrap_err();
        assert!(error.to_string().contains("not a pinned trust anchor"));
    }

    #[test]
    fn anchor_document_round_trips_and_validates_tier() {
        let (_, public) = key_pair(3);
        let doc = serde_json::json!({
            "anchors": [{
                "keyId": "official",
                "publicKeyBase64": BASE64.encode(public),
                "trustTier": 0
            }]
        });
        let anchors = TrustAnchorSet::from_json(&doc.to_string()).unwrap();
        assert_eq!(anchors.len(), 1);
        assert!(TrustAnchorSet::from_json(
            r#"{"anchors":[{"keyId":"x","publicKeyBase64":"AA","trustTier":9}]}"#
        )
        .is_err());
    }

    #[test]
    fn verify_dir_optional_allows_missing_signature_but_required_does_not() {
        let dir = std::env::temp_dir().join(format!("uea-sig-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plugin.json"), MANIFEST).unwrap();
        let anchors = TrustAnchorSet::default();
        assert_eq!(
            verify_manifest_dir(&dir, &anchors, SignaturePolicy::Optional).unwrap(),
            None
        );
        let required = verify_manifest_dir(&dir, &anchors, SignaturePolicy::Required).unwrap_err();
        assert_eq!(required.kind(), "signature_invalid");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn verify_dir_accepts_signed_package_and_rejects_tamper() {
        let (signing, public) = key_pair(11);
        let anchors = anchors_with(public, 0);
        let dir = std::env::temp_dir().join(format!("uea-sig-ok-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plugin.json"), MANIFEST).unwrap();
        let sig = sign_manifest(&signing, "k1", MANIFEST);
        std::fs::write(
            dir.join(SIGNATURE_FILE),
            serde_json::to_vec_pretty(&sig).unwrap(),
        )
        .unwrap();
        assert_eq!(
            verify_manifest_dir(&dir, &anchors, SignaturePolicy::Optional).unwrap(),
            Some(0)
        );
        // Tamper the manifest after signing -> verification fails.
        std::fs::write(dir.join("plugin.json"), b"{\"schema\":\"peers.plugin/v1\"}").unwrap();
        assert!(verify_manifest_dir(&dir, &anchors, SignaturePolicy::Optional).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
