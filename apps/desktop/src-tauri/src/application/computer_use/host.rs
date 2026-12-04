use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

#[derive(Clone)]
pub(super) struct DriverBinary {
    pub path: PathBuf,
    pub host_bundle_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriverManifest {
    binary: String,
    sha256: String,
    contract_version: String,
}

static HOST: OnceLock<(PathBuf, String)> = OnceLock::new();
static VERIFIED: Mutex<Option<DriverBinary>> = Mutex::new(None);

pub(crate) fn configure(app: &tauri::AppHandle) -> Result<(), String> {
    let resources = app
        .path()
        .resource_dir()
        .map(|directory| directory.join("cua-driver"))
        .map_err(|error| error.to_string());
    let directory = driver_directory(
        resources,
        cfg!(any(debug_assertions, feature = "acceptance-webdriver")),
    )?;
    let _ = HOST.set((directory, app.config().identifier.clone()));
    Ok(())
}

fn driver_directory(
    resources: Result<PathBuf, String>,
    allow_workspace: bool,
) -> Result<PathBuf, String> {
    if allow_workspace
        && !resources
            .as_ref()
            .is_ok_and(|directory| directory.join("manifest.json").is_file())
    {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.local/tools/cua-driver"))
    } else {
        resources
    }
}

pub(crate) fn is_available() -> bool {
    readiness().is_ok()
}

pub(crate) fn readiness() -> Result<(), String> {
    binary()?;
    if !permissions_granted() {
        return Err("COMPUTER_OS_PERMISSION_REQUIRED".into());
    }
    Ok(())
}

pub(crate) fn permissions_granted() -> bool {
    let permission = cua_driver_sdk::current_mac_os_permission_status();
    if !permission.accessibility || !permission.screen_recording {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        return ["DISPLAY", "WAYLAND_DISPLAY"]
            .iter()
            .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()));
    }
    #[cfg(not(target_os = "linux"))]
    true
}

pub(super) fn binary() -> Result<DriverBinary, String> {
    let mut verified = VERIFIED
        .lock()
        .map_err(|_| "COMPUTER_DRIVER_HOST_LOCK_FAILED")?;
    if let Some(binary) = verified.as_ref() {
        return Ok(binary.clone());
    }
    let (directory, bundle_id) = HOST.get().ok_or("COMPUTER_DRIVER_HOST_UNAVAILABLE")?;
    let bytes = std::fs::read(directory.join("manifest.json"))
        .map_err(|error| format!("COMPUTER_DRIVER_MANIFEST_UNAVAILABLE: {error}"))?;
    let manifest: DriverManifest = serde_json::from_slice(&bytes)
        .map_err(|error| format!("COMPUTER_DRIVER_MANIFEST_INVALID: {error}"))?;
    let expected_name = if cfg!(windows) {
        "cua-driver.exe"
    } else {
        "cua-driver"
    };
    if manifest.binary != expected_name
        || manifest.contract_version != cua_driver_contract::CONTRACT_VERSION
        || manifest.sha256.len() != 64
    {
        return Err("COMPUTER_DRIVER_MANIFEST_MISMATCH".into());
    }
    let path = directory.join(expected_name);
    let bytes = std::fs::read(&path)
        .map_err(|error| format!("COMPUTER_DRIVER_BINARY_UNAVAILABLE: {error}"))?;
    if hex::encode(Sha256::digest(&bytes)) != manifest.sha256 {
        return Err("COMPUTER_DRIVER_BINARY_DIGEST_MISMATCH".into());
    }
    let binary = DriverBinary {
        path,
        host_bundle_id: bundle_id.clone(),
    };
    *verified = Some(binary.clone());
    Ok(binary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unbundled_native_build_uses_the_prepared_workspace_worker() {
        let workspace =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.local/tools/cua-driver");
        assert_eq!(
            driver_directory(Err("unknown path".into()), true).unwrap(),
            workspace,
        );
        let missing = std::env::temp_dir().join(format!("missing-cua-{}", uuid::Uuid::new_v4()));
        assert_eq!(driver_directory(Ok(missing), true).unwrap(), workspace);
    }

    #[test]
    fn packaged_native_build_preserves_resource_errors_and_directory() {
        assert_eq!(
            driver_directory(Err("unknown path".into()), false).unwrap_err(),
            "unknown path",
        );
        let bundle = PathBuf::from("/packaged/resources/cua-driver");
        assert_eq!(driver_directory(Ok(bundle.clone()), false).unwrap(), bundle);
    }

    #[test]
    fn bundled_manifest_remains_preferred_in_native_development() {
        let bundle = std::env::temp_dir().join(format!("bundled-cua-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&bundle).unwrap();
        // Selection must not replace an invalid bundled manifest with another worker.
        std::fs::write(bundle.join("manifest.json"), b"invalid").unwrap();
        let selected = driver_directory(Ok(bundle.clone()), true).unwrap();
        std::fs::remove_dir_all(&bundle).unwrap();
        assert_eq!(selected, bundle);
    }
}
