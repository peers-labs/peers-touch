//! D21 `store.*` privileged capability policy and contract mapping.
//!
//! The official storefront (`peers.storefront`) drives source/install lifecycle
//! through the applet invoke gateway. The gateway already enforces the exact
//! trusted-manifest permission (`ensure_manifest_authorized`) and an active
//! session before [`crate::application::applets::dispatch_applet_capability`]
//! runs; in this codebase that trusted manifest grant is the owner's install-time
//! consent (the same model `network`/`skills` use). This module adds the
//! store-specific phase-1 control the generic gateway lacks: mutations are
//! restricted to high-trust callers (or an unsigned caller proven to come from
//! the pinned official tap), plus pure mapping between the SDK `store.*`
//! contract and the install kernel's records.
//!
//! It is I/O-free so the security matrix and contract mapping are hermetic. The
//! applets dispatcher assembles the caller trust facts and executes the kernel.

use serde_json::{json, Value};

use crate::application::extensibility::install::records::{SourceKind, SourceRecord};
use crate::domain::applets::authorize_manifest_permission;

/// The store methods the storefront SDK declares. The capability string is the
/// exact manifest permission checked by [`authorize_manifest_permission`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreMethod {
    /// `store.listSources` — read registered taps.
    ListSources,
    /// `store.listEntries` — read catalog/installed entries (read-only).
    ListEntries,
    /// `store.addSource` — register a new tap (mutation).
    AddSource,
    /// `store.removeSource` — remove a tap (mutation).
    RemoveSource,
    /// `store.install` — install from a source (mutation).
    Install,
    /// `store.uninstall` — remove an installed plugin (mutation).
    Uninstall,
}

impl StoreMethod {
    /// Exact capability / manifest permission for this method.
    pub fn capability(self) -> &'static str {
        match self {
            Self::ListSources => "store.listSources",
            Self::ListEntries => "store.listEntries",
            Self::AddSource => "store.addSource",
            Self::RemoveSource => "store.removeSource",
            Self::Install => "store.install",
            Self::Uninstall => "store.uninstall",
        }
    }

    /// Whether the call changes host state (source registry or installs).
    pub fn is_mutation(self) -> bool {
        !matches!(self, Self::ListSources | Self::ListEntries)
    }

    /// Parse a dot-notation method (`store.listSources`) or bare action. The
    /// host bridge splits `domain.action` before dispatch, so both forms occur.
    /// Unknown methods fail closed to `None`.
    pub fn parse(method: &str) -> Option<Self> {
        let normalized = method.trim();
        let action = normalized
            .strip_prefix("store.")
            .or_else(|| (!normalized.contains('.')).then_some(normalized))?;
        Some(match action {
            "listSources" => Self::ListSources,
            "listEntries" => Self::ListEntries,
            "addSource" | "registerSource" => Self::AddSource,
            "removeSource" => Self::RemoveSource,
            "install" | "installFromSource" => Self::Install,
            "uninstall" => Self::Uninstall,
            _ => return None,
        })
    }
}

/// Why a store call was denied. The dispatcher maps this to a typed error and
/// the audit sink records the stable reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreDenyReason {
    /// The method is not part of the store capability set.
    UnknownMethod,
    /// The manifest does not declare the exact `store.<method>` permission.
    ManifestNotGranted,
    /// A mutation caller is not sufficiently trusted for phase 1.
    TrustTooLow,
}

impl StoreDenyReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::UnknownMethod => "store.unknown-method",
            Self::ManifestNotGranted => "store.manifest-not-granted",
            Self::TrustTooLow => "store.trust-too-low",
        }
    }
}

/// Highest explicit trust tier allowed to mutate sources/installs in phase 1:
/// official (L0) and verified (L1).
pub const STORE_MUTATION_MAX_TRUST_TIER: u8 = 1;

/// Whether a mutation caller is trustworthy enough for phase 1.
///
/// - An explicit tier `0..=1` is always allowed.
/// - An explicit tier `2..=3` is denied even if provenance looks official: a
///   verified-low trust decision must win over a self-reported source id.
/// - Unknown trust (`None`, e.g. an unsigned first-party git install) is allowed
///   only when the record was installed from the pinned official tap.
pub fn mutation_trust_allowed(trust_tier: Option<u8>, official_provenance: bool) -> bool {
    match trust_tier {
        Some(tier) => tier <= STORE_MUTATION_MAX_TRUST_TIER,
        None => official_provenance,
    }
}

/// Authorize one store call. `permissions` are the trusted manifest capability
/// strings; `trust_tier`/`official_provenance` describe the calling storefront
/// install resolved by the dispatcher from the kernel record (never from params).
///
/// The gateway has already verified the active session and the exact manifest
/// grant; the permission check here is defense-in-depth for the standalone core.
pub fn authorize_store_call(
    method: StoreMethod,
    permissions: &[String],
    trust_tier: Option<u8>,
    official_provenance: bool,
) -> Result<(), StoreDenyReason> {
    if !authorize_manifest_permission(permissions, method.capability()) {
        return Err(StoreDenyReason::ManifestNotGranted);
    }
    if method.is_mutation() && !mutation_trust_allowed(trust_tier, official_provenance) {
        return Err(StoreDenyReason::TrustTooLow);
    }
    Ok(())
}

/// Parse + authorize in one step for the dispatcher.
pub fn authorize_store_capability(
    method: &str,
    permissions: &[String],
    trust_tier: Option<u8>,
    official_provenance: bool,
) -> Result<StoreMethod, StoreDenyReason> {
    let parsed = StoreMethod::parse(method).ok_or(StoreDenyReason::UnknownMethod)?;
    authorize_store_call(parsed, permissions, trust_tier, official_provenance)?;
    Ok(parsed)
}

/// Infer the kernel source kind from a locator supplied by the store SDK.
/// `git@host:org/repo.git` SCP-like URLs and `http(s)://`, `git://`, `ssh://`
/// are Git; anything else is treated as a local directory. The heuristic lives
/// in the install kernel so every entry point shares one authority.
pub fn infer_source_kind(locator: &str) -> crate::application::extensibility::install::SourceKind {
    crate::application::extensibility::install::infer_source_kind(locator)
}

/// Derive a stable source id and display name from a URL/path the storefront
/// only sends as `url`. Returns `(id, name)`. A locator without a repository
/// path (bare host or empty) is rejected rather than naming the source after
/// the host.
pub fn derive_source_identity(locator: &str) -> Result<(String, String), String> {
    let value = locator.trim();
    if value.is_empty() {
        return Err("store.addSource requires a URL or path".to_string());
    }

    // Strip the URL scheme (`https://host/org/repo` -> `host/org/repo`).
    let after_scheme = value
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(value);

    // SCP-like `git@host:org/repo` has no scheme; take the path after the colon.
    let path_part = if !value.contains("://") && value.contains('@') && value.contains(':') {
        value.rsplit_once(':').map(|(_, path)| path).unwrap_or("")
    } else {
        // URL/path: drop the host (everything before the first '/').
        match after_scheme.find('/') {
            Some(index) => &after_scheme[index + 1..],
            None => "",
        }
    };

    let raw_name = path_part
        .split('/')
        .filter(|segment| !segment.is_empty())
        .next_back()
        .unwrap_or("")
        .trim_end_matches(".git");

    if raw_name.is_empty() || raw_name == "." || raw_name == ".." {
        return Err(format!(
            "store.addSource requires a URL or path with a repository name, got {locator:?}"
        ));
    }
    let id: String = raw_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let id = id
        .trim_matches(|c| c == '-' || c == '.')
        .to_ascii_lowercase();
    if id.is_empty() {
        return Err(format!("could not derive a source id from {locator:?}"));
    }
    Ok((id, raw_name.to_string()))
}

/// Known tap-relative subdirectories for first-party plugin ids in
/// `peers-labs/peers-plugins`. The catalog (future OPP `catalog.json`) will
/// carry `subdir` for every entry; until then the official layout is pinned
/// here so the first-party storefront can install without guessing.
pub fn official_subdir(plugin_id: &str) -> Option<&'static str> {
    match plugin_id {
        "peers.storefront" => Some("storefront"),
        "peers.hello" => Some("applets/peers.hello"),
        "peers.dashboard" => Some("applets/peers.dashboard"),
        "peers.vocab" => Some("applets/peers.vocab"),
        _ => None,
    }
}

/// Resolve the tap subdirectory for an install request: an explicit
/// `subdir`/`pluginSubdir` param wins. Otherwise the pinned official layout is
/// used **only for the official tap**; a community tap must supply the subdir
/// (or a future `catalog.json` must carry it) so we never guess another source's
/// layout from a plugin id.
pub fn resolve_install_subdir(
    plugin_id: &str,
    source_id: &str,
    explicit: Option<&str>,
) -> Result<String, String> {
    if let Some(subdir) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
        return Ok(subdir.to_string());
    }
    if source_id == crate::application::extensibility::install::OFFICIAL_SOURCE_ID {
        if let Some(subdir) = official_subdir(plugin_id) {
            return Ok(subdir.to_string());
        }
    }
    Err(format!(
        "store.install has no tap subdir for {plugin_id:?} in source {source_id:?}; a catalog mapping or subdir param is required"
    ))
}

/// Strip a trailing slash run and an optional `.git` suffix.
fn strip_git_suffix(value: &str) -> &str {
    let mut value = value;
    while let Some(stripped) = value.strip_suffix('/') {
        value = stripped;
    }
    if value.len() >= 4 && value[value.len() - 4..].eq_ignore_ascii_case(".git") {
        value = &value[..value.len() - 4];
    }
    value
}

/// Canonical transport-independent identity for a remote Git locator:
/// `host/org/repo` with a lower-cased host and the case-sensitive path.
///
/// Accepts HTTPS/HTTP/`git://`/`ssh://` URLs (with optional `user@`) and SCP
/// forms (`git@host:org/repo`). Returns `None` for local paths and values that
/// do not parse as a remote repository. This is an exact identity, never a
/// substring match, so callers can safely compare transports without
/// broadening trust.
fn canonical_git_identity(locator: &str) -> Option<String> {
    let (authority, path) = if let Some(rest) = locator.split_once("://").map(|(_, rest)| rest) {
        // scheme://[user@]host[:port]/path
        let rest = rest.split_once('@').map(|(_, rest)| rest).unwrap_or(rest);
        match rest.split_once('/') {
            Some((authority, path)) => (authority, path),
            None => (rest, ""),
        }
    } else if locator.contains('@') && locator.contains(':') && !locator.starts_with('/') {
        // SCP-like [user@]host:path
        let after_user = locator.split_once('@').map(|(_, rest)| rest)?;
        let (host, path) = after_user.split_once(':')?;
        (host, path)
    } else {
        return None;
    };

    // Drop an explicit port for the identity; the pinned tap uses the default.
    let host = authority.split(':').next().unwrap_or(authority).trim();
    let path = strip_git_suffix(path).trim_matches('/');
    if host.is_empty() || path.is_empty() {
        return None;
    }
    Some(format!("{}/{path}", host.to_ascii_lowercase()))
}

/// Normalise a Git locator for identity comparison: equivalent HTTPS/SSH/SCP
/// spellings of the same repository compare equal (e.g. the pinned official
/// tap over `git@github.com:…`, `ssh://git@github.com/…` and `https://…`).
/// Local paths and unrecognised values keep trim/trailing-slash/`.git`
/// normalisation. Repository paths are case-sensitive; only the host is
/// lower-cased.
pub fn normalize_git_locator(locator: &str) -> String {
    let trimmed = locator.trim();
    if let Some(identity) = canonical_git_identity(trimmed) {
        return identity;
    }
    strip_git_suffix(trimmed).to_string()
}

/// Whether a locator points at the pinned official tap, tolerating a missing
/// `.git` suffix or trailing slash.
pub fn is_official_locator(locator: &str) -> bool {
    normalize_git_locator(locator)
        == normalize_git_locator(
            crate::application::extensibility::install::OFFICIAL_SOURCE_LOCATOR,
        )
}

/// The only provenance the mutation gate trusts for an unsigned caller: the
/// record must carry BOTH the reserved official source id and the pinned
/// locator. An id alone is spoofable because source ids are derived from URLs.
pub fn is_official_source(source_id: &str, locator: &str) -> bool {
    source_id == crate::application::extensibility::install::OFFICIAL_SOURCE_ID
        && is_official_locator(locator)
}

/// Map the kernel source kind to the storefront SDK wire vocabulary. The SDK
/// declares `git-tap | station-store | local-dir`; the kernel has no
/// station-store variant yet, so Git taps map to `git-tap`.
pub fn source_kind_wire(kind: SourceKind) -> &'static str {
    match kind {
        SourceKind::Git => "git-tap",
        SourceKind::Local => "local-dir",
    }
}

/// Project a kernel source record to the SDK `StoreSource` shape. `trusted` is
/// true only for the pinned official tap identity (reserved id AND canonical
/// locator); it is not inferred from the URL string a caller supplied.
pub fn source_to_store_json(record: &SourceRecord, official_id: &str) -> Value {
    let trusted = record.id == official_id && is_official_locator(&record.locator);
    json!({
        "id": record.id,
        "kind": source_kind_wire(record.kind),
        "url": record.locator,
        "branch": record.reference.clone().unwrap_or_default(),
        "trusted": trusted,
    })
}

/// Build an SDK `StoreEntry` from real manifest/catalog facts. All fields are
/// caller-independent projections; `installed`/`update_available` are supplied
/// by the catalog read model from the kernel install records.
#[allow(clippy::too_many_arguments)]
pub fn entry_to_store_json(
    id: &str,
    entry_type: &str,
    name: &str,
    description: &str,
    version: &str,
    source_id: &str,
    revision: &str,
    permissions: &[String],
    installed: bool,
    update_available: bool,
) -> Value {
    json!({
        "id": id,
        "type": entry_type,
        "name": name,
        "description": description,
        "version": version,
        "sourceId": source_id,
        "revision": revision,
        "installed": installed,
        "updateAvailable": update_available,
        "permissions": permissions,
    })
}

/// Extract the permission/capability list from a raw manifest document. The
/// canonical field is `capabilities`; accept `permissions` as a fallback for
/// manifests that use the gateway vocabulary directly. Non-string entries are
/// ignored rather than forwarded.
pub fn manifest_permissions(raw: &Value) -> Vec<String> {
    ["capabilities", "permissions"]
        .iter()
        .find_map(|field| raw.get(*field).and_then(Value::as_array))
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn perms(methods: &[&str]) -> Vec<String> {
        methods.iter().map(|s| (*s).to_string()).collect()
    }

    fn storefront_perms() -> Vec<String> {
        perms(&[
            "store.listSources",
            "store.listEntries",
            "store.addSource",
            "store.install",
            "store.uninstall",
        ])
    }

    #[test]
    fn parses_qualified_and_bare_actions() {
        assert_eq!(
            StoreMethod::parse("store.listSources"),
            Some(StoreMethod::ListSources)
        );
        assert_eq!(
            StoreMethod::parse("listSources"),
            Some(StoreMethod::ListSources)
        );
        assert_eq!(
            StoreMethod::parse("store.installFromSource"),
            Some(StoreMethod::Install)
        );
        assert_eq!(StoreMethod::parse("store.exfiltrate"), None);
    }

    #[test]
    fn read_allowed_with_manifest_grant_even_low_trust() {
        let perms = storefront_perms();
        assert!(authorize_store_call(StoreMethod::ListSources, &perms, Some(3), false).is_ok());
    }

    #[test]
    fn missing_manifest_permission_denies() {
        let perms = perms(&["store.listSources"]);
        assert_eq!(
            authorize_store_call(StoreMethod::Install, &perms, Some(0), true).unwrap_err(),
            StoreDenyReason::ManifestNotGranted,
        );
    }

    #[test]
    fn mutation_trust_matrix() {
        assert!(mutation_trust_allowed(Some(0), false));
        assert!(mutation_trust_allowed(Some(1), false));
        assert!(!mutation_trust_allowed(Some(2), true));
        assert!(!mutation_trust_allowed(Some(3), true));
        // Unknown trust is allowed only from the official tap.
        assert!(mutation_trust_allowed(None, true));
        assert!(!mutation_trust_allowed(None, false));
    }

    #[test]
    fn mutation_denied_without_trust() {
        let perms = storefront_perms();
        assert_eq!(
            authorize_store_call(StoreMethod::AddSource, &perms, None, false).unwrap_err(),
            StoreDenyReason::TrustTooLow,
        );
        assert!(authorize_store_call(StoreMethod::Install, &perms, None, true).is_ok());
    }

    #[test]
    fn capability_entry_reports_unknown_method() {
        let perms = storefront_perms();
        assert_eq!(
            authorize_store_capability("store.nope", &perms, Some(0), true).unwrap_err(),
            StoreDenyReason::UnknownMethod,
        );
    }

    #[test]
    fn derives_source_identity_from_git_urls_and_paths() {
        let (id, name) =
            derive_source_identity("https://github.com/peers-labs/peers-plugins.git").unwrap();
        assert_eq!(id, "peers-plugins");
        assert_eq!(name, "peers-plugins");
        let (id2, _) =
            derive_source_identity("git@github.com:peers-labs/peers-plugins.git").unwrap();
        assert_eq!(id2, "peers-plugins");
        let (id3, _) = derive_source_identity("/data/plugins/my_tap").unwrap();
        assert_eq!(id3, "my_tap");
        assert!(derive_source_identity("https://x.com/").is_err());
    }

    #[test]
    fn infers_kind() {
        assert_eq!(
            infer_source_kind("https://github.com/o/r.git"),
            crate::application::extensibility::install::SourceKind::Git
        );
        assert_eq!(
            infer_source_kind("git@github.com:o/r.git"),
            crate::application::extensibility::install::SourceKind::Git
        );
        assert_eq!(
            infer_source_kind("/home/me/plugins"),
            crate::application::extensibility::install::SourceKind::Local
        );
    }

    #[test]
    fn official_subdir_mapping_and_explicit_override() {
        assert_eq!(official_subdir("peers.storefront"), Some("storefront"));
        assert_eq!(official_subdir("peers.hello"), Some("applets/peers.hello"));
        assert_eq!(official_subdir("community.x"), None);
        const OFFICIAL: &str = "peers-plugins";
        assert_eq!(
            resolve_install_subdir("peers.storefront", OFFICIAL, Some("custom/dir")).unwrap(),
            "custom/dir"
        );
        assert!(resolve_install_subdir("community.x", OFFICIAL, None).is_err());
        assert_eq!(
            resolve_install_subdir("peers.storefront", OFFICIAL, None).unwrap(),
            "storefront"
        );
        // The pinned map must not be applied to a community source sharing an id.
        assert!(resolve_install_subdir("peers.storefront", "community-tap", None).is_err());
        assert_eq!(
            resolve_install_subdir("peers.storefront", "community-tap", Some("storefront"))
                .unwrap(),
            "storefront"
        );
    }

    #[test]
    fn unknown_trust_constant_is_fail_closed_l3() {
        assert_eq!(
            crate::application::extensibility::install::records::TRUST_TIER_UNTRUSTED,
            3
        );
    }

    #[test]
    fn official_provenance_requires_id_and_canonical_locator() {
        let canonical = "https://github.com/peers-labs/peers-plugins.git";
        assert!(is_official_source("peers-plugins", canonical));
        // Tolerate missing .git / trailing slash.
        assert!(is_official_source(
            "peers-plugins",
            "https://github.com/peers-labs/peers-plugins/"
        ));
        // Same id but a different locator is an impersonation, not official.
        assert!(!is_official_source(
            "peers-plugins",
            "https://evil.example/peers-plugins.git"
        ));
        // Canonical locator but wrong id is also rejected.
        assert!(!is_official_source("other", canonical));
        assert!(!is_official_source("peers-plugins", "/tmp/peers-plugins"));
        // P2-1: equivalent SSH/SCP/ssh:// spellings of the pinned tap count
        // as the official locator (same exact host + path).
        for ssh in [
            "git@github.com:peers-labs/peers-plugins.git",
            "git@github.com:peers-labs/peers-plugins",
            "ssh://git@github.com/peers-labs/peers-plugins.git",
            "ssh://git@github.com/peers-labs/peers-plugins/",
            "https://github.com/peers-labs/peers-plugins",
        ] {
            assert!(is_official_source("peers-plugins", ssh), "expected official: {ssh}");
        }
        // Transport normalisation must stay exact: same repo name on another
        // host or another org is still an impersonation.
        assert!(!is_official_source(
            "peers-plugins",
            "git@evil.example:peers-labs/peers-plugins.git"
        ));
        assert!(!is_official_source(
            "peers-plugins",
            "git@github.com:evil-org/peers-plugins.git"
        ));
    }

    #[test]
    fn normalizes_git_transports_to_one_identity() {
        let canonical = normalize_git_locator("https://github.com/peers-labs/peers-plugins.git");
        for equivalent in [
            "https://github.com/peers-labs/peers-plugins/",
            "http://github.com/peers-labs/peers-plugins",
            "git://github.com/peers-labs/peers-plugins.git",
            "ssh://git@github.com/peers-labs/peers-plugins.git",
            "git@github.com:peers-labs/peers-plugins.git",
            "GIT@GitHub.COM:peers-labs/peers-plugins.git",
        ] {
            assert_eq!(normalize_git_locator(equivalent), canonical, "{equivalent}");
        }
        // Local paths keep the legacy suffix-normalised form and never match.
        assert_eq!(normalize_git_locator("/data/tap/"), "/data/tap");
        assert_ne!(normalize_git_locator("/data/peers-plugins"), canonical);
        // Path case is significant even though the host is case-insensitive.
        assert_ne!(
            normalize_git_locator("https://github.com/Peers-Labs/peers-plugins"),
            canonical
        );
    }

    #[test]
    fn source_json_matches_sdk_shape_and_trusts_only_official_id() {
        let official = SourceRecord {
            id: "peers-plugins".to_string(),
            name: "Peers Plugin Store".to_string(),
            locator: "https://github.com/peers-labs/peers-plugins.git".to_string(),
            kind: SourceKind::Git,
            reference: None,
            enabled: true,
            added_at: 1,
        };
        let value = source_to_store_json(&official, "peers-plugins");
        assert_eq!(value["kind"], "git-tap");
        assert_eq!(value["branch"], "");
        assert_eq!(value["trusted"], true);

        let local = SourceRecord {
            id: "my-tap".to_string(),
            name: "My Tap".to_string(),
            locator: "/srv/tap".to_string(),
            kind: SourceKind::Local,
            reference: Some("main".to_string()),
            enabled: true,
            added_at: 1,
        };
        let local_value = source_to_store_json(&local, "peers-plugins");
        assert_eq!(local_value["kind"], "local-dir");
        assert_eq!(local_value["branch"], "main");
        assert_eq!(local_value["trusted"], false);

        // Reserved id but a non-canonical locator must not be presented trusted.
        let lookalike = SourceRecord {
            id: "peers-plugins".to_string(),
            name: "Lookalike".to_string(),
            locator: "https://evil.example/peers-plugins.git".to_string(),
            kind: SourceKind::Git,
            reference: None,
            enabled: true,
            added_at: 1,
        };
        assert_eq!(
            source_to_store_json(&lookalike, "peers-plugins")["trusted"],
            false
        );
    }

    #[test]
    fn entry_json_uses_camel_case_contract() {
        let value = entry_to_store_json(
            "peers.hello",
            "applet",
            "Hello",
            "desc",
            "0.1.0",
            "peers-plugins",
            "abc123",
            &["storage.read".to_string()],
            true,
            false,
        );
        assert_eq!(value["sourceId"], "peers-plugins");
        assert_eq!(value["updateAvailable"], false);
        assert_eq!(value["permissions"][0], "storage.read");
    }

    #[test]
    fn manifest_permissions_prefers_capabilities_and_filters_non_strings() {
        let raw = serde_json::json!({
            "capabilities": ["store.install", 3, "network.request"],
            "permissions": ["should-not-win"]
        });
        assert_eq!(
            manifest_permissions(&raw),
            vec!["store.install", "network.request"]
        );
        let fallback = serde_json::json!({ "permissions": ["a"] });
        assert_eq!(manifest_permissions(&fallback), vec!["a"]);
        let none = serde_json::json!({});
        assert!(manifest_permissions(&none).is_empty());
    }
}
