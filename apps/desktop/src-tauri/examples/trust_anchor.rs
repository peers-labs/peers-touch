//! Operational trust-root tooling for UEA plugin manifest signing (UEA-B/B-2).
//!
//! This is the owner/operator-side companion to the kernel verifier in
//! `application/extensibility/install/signing.rs`. It mints Ed25519 trust
//! roots, emits the pinned `trust-anchors.json` document the Desktop Host loads
//! from `<data>/plugins/trust-anchors.json`, and signs a shipped `plugin.json`
//! into the detached `plugin.sig.json` sidecar.
//!
//! The wire format here MUST stay byte-for-byte identical to `signing.rs`:
//! signature = Ed25519_sign(sha-ish domain prefix || exact plugin.json bytes),
//! base64 (standard, no padding stripped) for both the public key and signature.
//!
//! This tool never contacts the network and never embeds an official key: the
//! trust root is minted and held by the release/operator channel.
//!
//! Subcommands:
//!   gen-anchor       Generate a new root keypair + anchor document.
//!   anchor-from-seed Derive an anchor document from an existing 32-byte seed.
//!   sign             Sign a plugin directory's exact plugin.json.
//!
//! Run with: `cargo run --example trust_anchor -- --help`

use std::fs;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};

/// MUST equal `SIGNATURE_DOMAIN` in install/signing.rs.
const SIGNATURE_DOMAIN: &[u8] = b"peers.plugin/v1/manifest-signature\n";
const SIGNATURE_FILE: &str = "plugin.sig.json";

#[derive(Debug)]
struct ToolError(String);

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ToolError {}

fn err(message: impl Into<String>) -> ToolError {
    ToolError(message.into())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("gen-anchor") => gen_anchor(&args[1..], false),
        Some("anchor-from-seed") => gen_anchor(&args[1..], true),
        Some("sign") => sign(&args[1..]),
        Some("--help") | Some("-h") | Some("help") | None => {
            print_help();
            return;
        }
        Some(other) => Err(err(format!("unknown subcommand `{other}`"))),
    };
    if let Err(error) = result {
        eprintln!("trust-anchor: error: {error}");
        std::process::exit(2);
    }
}

fn print_help() {
    eprintln!(
        "usage:\n  \
         trust_anchor gen-anchor --key-id <id> --tier 0..3 --out trust-anchors.json [--seed-out seed.b64]\n  \
         trust_anchor anchor-from-seed --seed-b64 <32-byte seed> --key-id <id> --tier 0..3 --out trust-anchors.json\n  \
         trust_anchor sign --seed-b64 <32-byte seed> --key-id <id> --plugin-dir <dir>\n\n  \
         tier: 0=L0-official 1=L1-verified 2=L2-community 3=L3-untrusted\n  \
         The seed is the raw 32-byte Ed25519 seed encoded standard base64."
    );
}

fn parse_flags(args: &[String]) -> Result<std::collections::HashMap<String, String>, ToolError> {
    let mut map = std::collections::HashMap::new();
    let mut iter = args.iter();
    while let Some(flag) = iter.next() {
        let key = flag
            .strip_prefix("--")
            .ok_or_else(|| err(format!("expected --flag, got `{flag}`")))?;
        let value = iter
            .next()
            .ok_or_else(|| err(format!("flag --{key} requires a value")))?;
        map.insert(key.to_string(), value.clone());
    }
    Ok(map)
}

fn require<'a>(
    flags: &'a std::collections::HashMap<String, String>,
    key: &str,
) -> Result<&'a str, ToolError> {
    flags
        .get(key)
        .map(String::as_str)
        .ok_or_else(|| err(format!("missing required --{key}")))
}

fn parse_tier(value: &str) -> Result<u8, ToolError> {
    let tier: u8 = value
        .parse()
        .map_err(|_| err(format!("--tier must be 0..=3, got `{value}`")))?;
    if tier > 3 {
        return Err(err(format!("--tier must be 0..=3, got {tier}")));
    }
    Ok(tier)
}

fn decode_seed(value: &str) -> Result<SigningKey, ToolError> {
    let bytes = B64
        .decode(value.trim())
        .map_err(|e| err(format!("seed is not valid base64: {e}")))?;
    let seed: [u8; 32] = bytes
        .try_into()
        .map_err(|_| err("seed must decode to exactly 32 bytes"))?;
    Ok(SigningKey::from_bytes(&seed))
}

fn anchor_document(key_id: &str, public_b64: &str, tier: u8) -> String {
    format!(
        "{{\n  \"anchors\": [\n    {{\n      \"keyId\": {key_id_json},\n      \"publicKeyBase64\": {public_b64_json},\n      \"trustTier\": {tier}\n    }}\n  ]\n}}\n",
        key_id_json = serde_json::to_string(key_id).unwrap_or_else(|_| "\"\"".into()),
        public_b64_json = serde_json::to_string(public_b64).unwrap_or_else(|_| "\"\"".into()),
    )
}

fn write_private_seed(path: &Path, seed_b64: &str) -> Result<(), ToolError> {
    fs::write(path, format!("{seed_b64}\n"))
        .map_err(|e| err(format!("write {}: {e}", path.display())))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, permissions)
            .map_err(|e| err(format!("chmod 600 {}: {e}", path.display())))?;
    }
    Ok(())
}

fn gen_anchor(args: &[String], from_seed: bool) -> Result<(), ToolError> {
    let flags = parse_flags(args)?;
    let key_id = require(&flags, "key-id")?;
    if key_id.trim().is_empty() {
        return Err(err("--key-id must not be empty"));
    }
    let tier = parse_tier(require(&flags, "tier")?)?;
    let out = PathBuf::from(require(&flags, "out")?);

    let signing_key = if from_seed {
        decode_seed(require(&flags, "seed-b64")?)?
    } else {
        SigningKey::generate(&mut rand::rngs::OsRng)
    };
    let seed_b64 = B64.encode(signing_key.to_bytes());
    let public_b64 = B64.encode(signing_key.verifying_key().to_bytes());

    if let Some(parent) = out.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| err(format!("create {}: {e}", parent.display())))?;
        }
    }
    fs::write(&out, anchor_document(key_id, &public_b64, tier))
        .map_err(|e| err(format!("write {}: {e}", out.display())))?;

    if !from_seed {
        if let Some(seed_out) = flags.get("seed-out") {
            write_private_seed(Path::new(seed_out), &seed_b64)?;
            eprintln!(
                "wrote private seed (mode 600) to {seed_out}; keep it offline and NEVER commit it"
            );
        } else {
            eprintln!("private seed (keep offline, NEVER commit): {seed_b64}");
        }
    }

    eprintln!(
        "wrote trust anchor ({key_id}, tier {tier}) to {}",
        out.display()
    );
    eprintln!("publicKeyBase64: {public_b64}");
    Ok(())
}

fn sign(args: &[String]) -> Result<(), ToolError> {
    let flags = parse_flags(args)?;
    let key_id = require(&flags, "key-id")?;
    let signing_key = decode_seed(require(&flags, "seed-b64")?)?;
    let plugin_dir = PathBuf::from(require(&flags, "plugin-dir")?);
    let manifest_path = plugin_dir.join("plugin.json");
    let manifest_bytes = fs::read(&manifest_path)
        .map_err(|e| err(format!("read {}: {e}", manifest_path.display())))?;

    let mut signed = Vec::with_capacity(SIGNATURE_DOMAIN.len() + manifest_bytes.len());
    signed.extend_from_slice(SIGNATURE_DOMAIN);
    signed.extend_from_slice(&manifest_bytes);
    let signature = signing_key.sign(&signed);

    let sidecar = serde_json::json!({
        "keyId": key_id,
        "signature": B64.encode(signature.to_bytes()),
    });
    let sidecar_path = plugin_dir.join(SIGNATURE_FILE);
    fs::write(
        &sidecar_path,
        serde_json::to_string_pretty(&sidecar).map_err(|e| err(e.to_string()))? + "\n",
    )
    .map_err(|e| err(format!("write {}: {e}", sidecar_path.display())))?;
    eprintln!(
        "wrote {} for {}",
        sidecar_path.display(),
        manifest_path.display()
    );
    Ok(())
}
