// On-disk cache for remote profile images (avatars and covers).
//
// Ported from the desktop `infrastructure::avatar_cache` design: the cache key
// is the transport-independent canonical identity (`/sub-oss/file?key=...`
// for Station media, full URL for external media), never a per-process proxy
// origin or projection token. Bytes are stored as real files (no base64 and no
// localStorage quota), atomically replaced so a refresh never leaves a partial
// image. The cache directory is supplied by the caller (the Tauri command
// resolves the app data dir), which keeps this module pure and unit-testable.

use std::fs;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::error::{MobileError, MobileResult};

/// Canonical, route-independent identity used as the cache key.
///
/// Station media reached through a local proxy carries a rotating origin/port
/// (`http://127.0.0.1:<proxy>/sub-oss/...`); strip the origin so the same OSS
/// object always maps to `/sub-oss/file?key=...`. External URLs keep origin.
pub(crate) fn canonical_identity(raw: &str) -> MobileResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(MobileError::invalid_input("mobile.avatar.emptyIdentity"));
    }
    if trimmed.starts_with('/') {
        return Ok(trimmed.to_string());
    }
    if let Ok(url) = reqwest::Url::parse(trimmed) {
        if url.path() == "/sub-oss/file" {
            let identity = match url.query() {
                Some(query) => format!("{}?{query}", url.path()),
                None => url.path().to_string(),
            };
            return Ok(identity);
        }
    }
    Ok(trimmed.to_string())
}

/// Deterministic content filename: first 16 hex chars of SHA-256 + extension.
pub(crate) fn local_filename(identity: &str) -> String {
    let digest = Sha256::digest(identity.as_bytes());
    let hash = hex::encode(digest);
    let extension = Path::new(identity)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("img");
    let clean_extension: String = extension
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(4)
        .collect();
    let extension = if clean_extension.is_empty() {
        "img"
    } else {
        &clean_extension
    };
    format!("{}.{extension}", &hash[..16])
}

/// Returns the cached file for `identity` when it exists and is non-empty.
pub(crate) fn lookup(dir: &Path, identity: &str) -> Option<PathBuf> {
    if identity.trim().is_empty() {
        return None;
    }
    let path = dir.join(local_filename(identity));
    let present = path.exists() && path.metadata().map(|meta| meta.len() > 0).unwrap_or(false);
    present.then_some(path)
}

/// Atomically persist `bytes` under `dir` keyed by `identity`; same identity
/// replaces the previous file in place.
pub(crate) fn store_bytes(dir: &Path, identity: &str, bytes: &[u8]) -> MobileResult<PathBuf> {
    if bytes.is_empty() {
        return Err(MobileError::station_transport("mobile.avatar.emptyBody"));
    }
    fs::create_dir_all(dir).map_err(|error| {
        MobileError::coded(
            "mobile.avatar.cacheIo",
            format!("create cache dir: {error}"),
        )
    })?;
    let dest = dir.join(local_filename(identity));
    let temporary = dir.join(format!(".{}.tmp", ulid::Ulid::new()));
    fs::write(&temporary, bytes).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        MobileError::coded(
            "mobile.avatar.cacheIo",
            format!("write cache file: {error}"),
        )
    })?;
    if let Err(error) = fs::rename(&temporary, &dest) {
        let _ = fs::remove_file(&temporary);
        return Err(MobileError::coded(
            "mobile.avatar.cacheIo",
            format!("commit cache file: {error}"),
        ));
    }
    Ok(dest)
}

/// Build the `avatar-cache://localhost/<file>` URL the WebView loads. The
/// dedicated scheme is registered in lib.rs (the built-in `asset` protocol is
/// not enabled on mobile), mirroring the proven `profile-image` scheme.
pub(crate) fn cache_url(file_name: &str) -> String {
    format!("avatar-cache://localhost/{file_name}")
}

/// Serve a cached file for the `avatar-cache` URI scheme. Only the bare,
/// content-addressed file name is accepted — never a path or `..` segment.
pub(crate) fn serve_cached<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    use tauri::Manager;
    fn not_found() -> tauri::http::Response<Vec<u8>> {
        tauri::http::Response::builder()
            .status(tauri::http::StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
    }

    if request.method() != tauri::http::Method::GET && request.method() != tauri::http::Method::HEAD
    {
        return not_found();
    }
    let name = request.uri().path().trim_start_matches('/');
    if !is_cached_file_name(name) {
        return not_found();
    }
    let directory = match app.path().app_data_dir() {
        Ok(dir) => dir.join("files").join("avatars"),
        Err(_) => return not_found(),
    };
    let path = directory.join(name);
    if !path.is_file() {
        return not_found();
    }
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(_) => return not_found(),
    };
    tauri::http::Response::builder()
        .header("Content-Type", mime_for(name))
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .body(bytes)
        .unwrap_or_else(|_| not_found())
}

/// Our stored names are `16 hex chars + "." + 1..4 alphanumeric extension`.
fn is_cached_file_name(name: &str) -> bool {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let mut parts = name.split('.');
    let stem = parts.next().unwrap_or("");
    let extension = parts.next().unwrap_or("");
    let no_more = parts.next().is_none();
    no_more
        && stem.len() == 16
        && stem.bytes().all(|b| b.is_ascii_hexdigit())
        && !extension.is_empty()
        && extension.len() <= 4
        && extension.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn mime_for(name: &str) -> &'static str {
    match Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn station_identity_drops_rotating_proxy_origin() {
        let path = "/sub-oss/file?key=2026/12/14/a.jpg";
        assert_eq!(canonical_identity(path).unwrap(), path);
        assert_eq!(
            canonical_identity(&format!("http://127.0.0.1:49675{path}")).unwrap(),
            path
        );
        assert_eq!(
            canonical_identity(&format!("https://station.example{path}")).unwrap(),
            path
        );
    }

    #[test]
    fn external_identity_keeps_origin() {
        let url = "https://avatars.githubusercontent.com/u/20906540?v=4";
        assert_eq!(canonical_identity(url).unwrap(), url);
    }

    #[test]
    fn empty_identity_rejected() {
        assert!(canonical_identity("   ").is_err());
    }

    #[test]
    fn filename_is_stable_and_sanitizes_extension() {
        let identity = "/sub-oss/file?key=a/b.png";
        assert_eq!(local_filename(identity), local_filename(identity));
        let name = local_filename(identity);
        assert!(name.ends_with(".png"), "unexpected name {name}");
        assert_eq!(name.len(), 16 + 1 + 3);
    }

    #[test]
    fn store_then_lookup_serves_bytes_and_refresh_replaces() {
        let dir = std::env::temp_dir().join(format!(
            "peers-mobile-avatar-cache-{}-{}",
            std::process::id(),
            ulid::Ulid::new()
        ));
        let identity = "/sub-oss/file?key=avatar.png";

        let first = store_bytes(&dir, identity, b"first").unwrap();
        assert_eq!(lookup(&dir, identity).as_deref(), Some(first.as_path()));
        let refreshed = store_bytes(&dir, identity, b"second-bytes").unwrap();
        assert_eq!(refreshed, first);
        assert_eq!(fs::read(&first).unwrap(), b"second-bytes");

        assert!(lookup(&dir, "/sub-oss/file?key=missing.png").is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn store_rejects_empty_body() {
        let dir = std::env::temp_dir().join(format!(
            "peers-mobile-avatar-cache-empty-{}-{}",
            std::process::id(),
            ulid::Ulid::new()
        ));
        assert!(store_bytes(&dir, "x", b"").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cached_file_name_accepts_content_names_and_rejects_traversal() {
        assert!(is_cached_file_name("0123456789abcdef.jpg"));
        assert!(is_cached_file_name("abcdef0123456789.png"));
        assert!(!is_cached_file_name("../etc/passwd"));
        assert!(!is_cached_file_name("0123456789abcdef/../../x.jpg"));
        assert!(!is_cached_file_name("0123456789abcdef.jpeg.exe"));
        assert!(!is_cached_file_name("short.jpg"));
        assert!(!is_cached_file_name("0123456789abcdef"));
    }
}
