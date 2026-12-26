//! Minimal load-bearing validation for `peers.plugin/v1` manifests.
//!
//! The full JSON Schema (including conditional `storefront` constraints and
//! every optional field) is enforced by the cross-language Conformance Kit
//! (`tooling/scripts/plugin-conformance`). The install kernel only validates the
//! identity/version/type invariants it needs before materialising a revision;
//! richer capability and runtime validation belongs to the type-specific
//! loaders (B0/B1/B2).

use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

use super::error::InstallError;
use super::records::PluginType;

pub const PLUGIN_SCHEMA_V1: &str = "peers.plugin/v1";

/// The subset of `plugin.json` the install kernel reasons about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginManifest {
    pub schema: String,
    pub id: String,
    pub name: String,
    pub version: String,
    pub plugin_type: PluginType,
}

impl PluginManifest {
    /// Parse and validate a manifest document.
    pub fn parse(bytes: &[u8]) -> Result<Self, InstallError> {
        let value: Value =
            serde_json::from_slice(bytes).map_err(|error| InstallError::ManifestInvalid {
                path: "plugin.json".to_string(),
                detail: format!("invalid JSON: {error}"),
            })?;
        let object = value
            .as_object()
            .ok_or_else(|| InstallError::ManifestInvalid {
                path: "plugin.json".to_string(),
                detail: "manifest root must be a JSON object".to_string(),
            })?;

        let schema = required_string(object, "schema")?;
        if schema != PLUGIN_SCHEMA_V1 {
            return Err(InstallError::ManifestInvalid {
                path: "plugin.json".to_string(),
                detail: format!(
                    "unsupported schema {schema:?}; only {PLUGIN_SCHEMA_V1} is accepted"
                ),
            });
        }

        let id = required_string(object, "id")?;
        if !is_valid_plugin_id(&id) {
            return Err(InstallError::ManifestInvalid {
                path: "id".to_string(),
                detail: format!("id {id:?} must match ^[a-z0-9]+(\\.[a-z0-9-]+)+$"),
            });
        }

        let name = required_string(object, "name")?;
        if name.trim().is_empty() {
            return Err(InstallError::ManifestInvalid {
                path: "name".to_string(),
                detail: "name must not be empty".to_string(),
            });
        }

        let version = required_string(object, "version")?;
        if !is_valid_semver(&version) {
            return Err(InstallError::ManifestInvalid {
                path: "version".to_string(),
                detail: format!("version {version:?} must be semver like 1.2.3 or 1.2.3-rc.1"),
            });
        }

        let type_value = required_string(object, "type")?;
        let plugin_type =
            parse_plugin_type(&type_value).ok_or_else(|| InstallError::ManifestInvalid {
                path: "type".to_string(),
                detail: format!(
                    "type {type_value:?} must be one of applet|storefront|skill|agent|mcp|provider"
                ),
            })?;

        Ok(Self {
            schema,
            id,
            name,
            version,
            plugin_type,
        })
    }

    /// Read and parse `plugin.json` from a materialised plugin directory.
    pub fn read_from_dir(dir: &Path) -> Result<(Self, PathBuf), InstallError> {
        let path = dir.join("plugin.json");
        let bytes = fs::read(&path).map_err(|error| InstallError::ManifestInvalid {
            path: path.display().to_string(),
            detail: format!("cannot read plugin.json: {error}"),
        })?;
        let manifest = Self::parse(&bytes)?;
        Ok((manifest, path))
    }
}

fn required_string(
    object: &serde_json::Map<String, Value>,
    field: &str,
) -> Result<String, InstallError> {
    object
        .get(field)
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| InstallError::ManifestInvalid {
            path: field.to_string(),
            detail: format!("missing or empty string field {field:?}"),
        })
}

fn parse_plugin_type(value: &str) -> Option<PluginType> {
    Some(match value {
        "applet" => PluginType::Applet,
        "storefront" => PluginType::Storefront,
        "skill" => PluginType::Skill,
        "agent" => PluginType::Agent,
        "mcp" => PluginType::Mcp,
        "provider" => PluginType::Provider,
        _ => return None,
    })
}

/// Dotted lowercase id with at least two segments, matching the schema pattern.
pub fn is_valid_plugin_id(id: &str) -> bool {
    if id.len() > 128 {
        return false;
    }
    let mut segments = id.split('.');
    let first = segments.next().unwrap_or("");
    if first.is_empty()
        || !first
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        return false;
    }
    let mut rest_count = 0;
    for segment in segments {
        rest_count += 1;
        if segment.is_empty()
            || segment.starts_with('-')
            || segment.ends_with('-')
            || !segment
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return false;
        }
    }
    rest_count >= 1
}

/// Semver core plus optional prerelease/build suffix, matching the schema.
pub fn is_valid_semver(version: &str) -> bool {
    let core = version.split('+').next().unwrap_or(version);
    let mut parts = core.split('-');
    let numeric = parts.next().unwrap_or("");
    let mut nums = numeric.split('.');
    let major = nums.next().unwrap_or("");
    let minor = nums.next().unwrap_or("");
    let patch = nums.next().unwrap_or("");
    if nums.next().is_some() {
        return false;
    }
    let numeric_ok = |part: &str| {
        !part.is_empty()
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part.len() == 1 || !part.starts_with('0'))
    };
    if !numeric_ok(major) || !numeric_ok(minor) || !numeric_ok(patch) {
        return false;
    }
    if let Some(pre) = parts.next() {
        if pre.is_empty() || parts.next().is_some() {
            return false;
        }
        let valid = pre.split('.').all(|ident| {
            !ident.is_empty()
                && ident
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && !(ident.bytes().all(|b| b.is_ascii_digit())
                    && ident.len() > 1
                    && ident.starts_with('0'))
        });
        if !valid {
            return false;
        }
    }
    true
}

/// Deterministic content fingerprint of a plugin tree.
///
/// Files are visited in sorted relative-path order; each entry is hashed as
/// `path-len | path | content-len | content`, so the digest is stable across
/// machines and independent of directory entry ordering.
pub fn fingerprint_tree(root: &Path) -> Result<String, InstallError> {
    let mut files = Vec::new();
    collect_files(root, root, &mut files)?;
    files.sort_by(|a, b| a.0.cmp(&b.0));

    let mut hasher = Sha256::new();
    for (relative, absolute) in files {
        let bytes = fs::read(&absolute).map_err(|error| InstallError::Integrity {
            detail: format!("cannot hash {}: {error}", absolute.display()),
        })?;
        hasher.update((relative.len() as u64).to_le_bytes());
        hasher.update(relative.as_bytes());
        hasher.update((bytes.len() as u64).to_le_bytes());
        hasher.update(&bytes);
    }
    Ok(format!("sha256:{:x}", hasher.finalize()))
}

fn collect_files(
    root: &Path,
    dir: &Path,
    files: &mut Vec<(String, PathBuf)>,
) -> Result<(), InstallError> {
    for entry in fs::read_dir(dir).map_err(|error| InstallError::Io {
        detail: format!("cannot read directory {}: {error}", dir.display()),
    })? {
        let entry = entry.map_err(|error| InstallError::Io {
            detail: format!("cannot read directory entry: {error}"),
        })?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|error| InstallError::Io {
            detail: format!("cannot stat {}: {error}", path.display()),
        })?;
        if file_type.is_symlink() {
            return Err(InstallError::ManifestInvalid {
                path: path.display().to_string(),
                detail: "symlinks are not allowed in an installed plugin".to_string(),
            });
        }
        if file_type.is_dir() {
            collect_files(root, &path, files)?;
        } else if file_type.is_file() {
            let relative = path
                .strip_prefix(root)
                .map_err(|_| InstallError::Io {
                    detail: format!("path {} escaped plugin root", path.display()),
                })?
                .components()
                .map(|component| match component {
                    std::path::Component::Normal(part) => Ok(part.to_string_lossy().into_owned()),
                    _ => Err(InstallError::ManifestInvalid {
                        path: path.display().to_string(),
                        detail: "invalid path component in plugin tree".to_string(),
                    }),
                })
                .collect::<Result<Vec<_>, _>>()?
                .join("/");
            files.push((relative, path));
        }
    }
    Ok(())
}

/// Recursively copy a plugin directory into an empty destination.
///
/// Relative paths are validated against traversal and symlinks; this mirrors the
/// managed-package extraction guards.
pub fn copy_plugin_tree(src: &Path, dst: &Path) -> Result<(), InstallError> {
    fs::create_dir_all(dst).map_err(|error| InstallError::Io {
        detail: format!("cannot create staging dir {}: {error}", dst.display()),
    })?;
    copy_dir_recursive(src, dst)
}

fn ignored_copy_entry(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(
            "node_modules"
                | ".pnpm-store"
                | ".venv"
                | "venv"
                | "__pycache__"
                | ".vite"
                | ".turbo"
                | ".cache"
                | "coverage"
                | "target"
                | ".DS_Store"
        )
    )
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), InstallError> {
    for entry in fs::read_dir(src).map_err(|error| InstallError::Io {
        detail: format!("cannot read {}: {error}", src.display()),
    })? {
        let entry = entry.map_err(|error| InstallError::Io {
            detail: format!("cannot read directory entry: {error}"),
        })?;
        if ignored_copy_entry(&entry.file_name()) {
            continue;
        }
        let file_type = entry.file_type().map_err(|error| InstallError::Io {
            detail: format!("cannot stat {}: {error}", entry.path().display()),
        })?;
        if file_type.is_symlink() {
            return Err(InstallError::ManifestInvalid {
                path: entry.path().display().to_string(),
                detail: "symlinks are not allowed in a plugin source".to_string(),
            });
        }
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            fs::create_dir_all(&target).map_err(|error| InstallError::Io {
                detail: format!("cannot create {}: {error}", target.display()),
            })?;
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target).map_err(|error| InstallError::Io {
                detail: format!(
                    "cannot copy {} to {}: {error}",
                    entry.path().display(),
                    target.display()
                ),
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_canonical_manifest() {
        let bytes = br#"{
          "schema":"peers.plugin/v1","id":"peers.hello","type":"applet",
          "name":"Hello","version":"0.1.0"
        }"#;
        let manifest = PluginManifest::parse(bytes).unwrap();
        assert_eq!(manifest.plugin_type, PluginType::Applet);
    }

    #[test]
    fn rejects_unknown_schema_v2() {
        let bytes = br#"{"schema":"peers.plugin/v2","id":"a.b","type":"skill","name":"x","version":"1.0.0"}"#;
        assert!(matches!(
            PluginManifest::parse(bytes),
            Err(InstallError::ManifestInvalid { .. })
        ));
    }

    #[test]
    fn id_rules_match_schema() {
        assert!(is_valid_plugin_id("peers.hello"));
        assert!(is_valid_plugin_id("peers.storefront"));
        assert!(!is_valid_plugin_id("hello"));
        assert!(!is_valid_plugin_id("Peers.Hello"));
        assert!(!is_valid_plugin_id("peers-.hello"));
        assert!(!is_valid_plugin_id("peers.hello-"));
        assert!(!is_valid_plugin_id(".peers.hello"));
    }

    #[test]
    fn semver_rules_match_schema() {
        assert!(is_valid_semver("0.1.0"));
        assert!(is_valid_semver("1.2.3-rc.1"));
        assert!(is_valid_semver("1.2.3+build.42"));
        assert!(!is_valid_semver("1.2"));
        assert!(!is_valid_semver("01.2.3"));
        assert!(!is_valid_semver("1.2.3-01"));
    }

    #[test]
    fn copy_skips_local_development_directories() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::env::temp_dir().join(format!(
            "peers-plugin-copy-test-{}-{unique}",
            std::process::id()
        ));
        let src = base.join("src");
        let dst = base.join("dst");
        fs::create_dir_all(src.join("node_modules")).unwrap();
        fs::write(src.join("plugin.json"), b"{}").unwrap();
        fs::write(src.join("node_modules/pkg.js"), b"dev dependency").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/nonexistent-peers-plugin-dep", src.join("node_modules/linked"))
            .unwrap();

        copy_plugin_tree(&src, &dst).unwrap();

        assert!(dst.join("plugin.json").is_file());
        assert!(!dst.join("node_modules").exists());
        let _ = fs::remove_dir_all(base);
    }
}
