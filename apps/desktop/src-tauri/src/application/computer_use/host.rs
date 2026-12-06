use serde::{Deserialize, Serialize};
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MacPermissions {
    accessibility: bool,
    screen_recording: bool,
    direct_capture_consent: &'static str,
}

pub(crate) fn mac_permissions() -> Option<MacPermissions> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let status = cua_driver_sdk::current_mac_os_permission_status();
    Some(MacPermissions {
        accessibility: status.accessibility,
        screen_recording: status.screen_recording,
        direct_capture_consent: direct_capture_consent(),
    })
}

fn direct_capture_consent() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        if cua_platform_macos::capture_consent::direct_capture_consented() {
            "granted"
        } else if cua_platform_macos::capture_consent::capture_blocked_reason().is_some() {
            "required"
        } else {
            // Bare executables and unreadable approvals cannot prove host consent.
            "not_checked"
        }
    }
    #[cfg(not(target_os = "macos"))]
    { "not_checked" }
}

/// The existing authenticated host action, never a sampling or Agent-tool path.
pub(crate) async fn request_mac_permissions(
    app: &tauri::AppHandle, actor: &str, session_ref: Option<&str>, direct_capture: bool,
) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Err("COMPUTER_MAC_PERMISSION_NOT_APPLICABLE".into());
    }
    if direct_capture {
        // Retain the original owner before resolving an attachment. A grant
        // cannot resume a retired or replaced task, or select another target.
        let owner = session_ref.map(|reference| super::session_owner(actor, reference)).transpose()?;
        if let Some(owner) = &owner { consent_session_active(owner)?; }
        let target = session_ref.map(|reference|
            super::window::observation_target(app, actor, reference)).transpose()?;
        let result = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            tauri::async_runtime::spawn_blocking(request_direct_capture),
        ).await.map_err(|_| "COMPUTER_DIRECT_CAPTURE_PROBE_TIMED_OUT")?
            .map_err(|error| error.to_string())?;
        if let Some(owner) = &owner { consent_session_active(owner)?; }
        if let (Some(reference), Some((_, revision))) = (session_ref, target) {
            super::window::with_target_revision(app, actor, reference, revision, || ())?;
        }
        // The mirror sampler owns fresh target/consent checks and any next
        // frame. This action neither resets its error nor changes task state.
        return result;
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || { let _ = sender.send(request_tcc_permissions()); })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?
}

fn consent_session_active(owner: &super::SessionOwner) -> Result<(), String> {
    if owner.session.is_expired()
        || owner.session.retirement_guard().load(std::sync::atomic::Ordering::Acquire)
        || !matches!(owner.session.snapshot()?.state.as_str(),
            "ready" | "running" | "pausing" | "paused" | "unavailable")
    {
        return Err("COMPUTER_SESSION_STOPPED".into());
    }
    Ok(())
}

fn request_direct_capture() -> Result<(), String> {
    // The guard lives in the probe worker even if the caller times out; a
    // second click cannot start another prompt while that probe is still live.
    static REQUEST: Mutex<()> = Mutex::new(());
    let _request = REQUEST.try_lock().map_err(|_| "COMPUTER_PERMISSION_REQUEST_IN_PROGRESS")?;
    if !permissions_granted() {
        return Err("COMPUTER_OS_PERMISSION_REQUIRED".into());
    }
    #[cfg(target_os = "macos")]
    {
        // Public pinned Cua grant probe: tiny display frame, discarded in Cua.
        // Ordinary captures retain Cua's direct-consent refusal unchanged.
        direct_capture_result(cua_platform_macos::capture::capture_probe_frame())
    }
    #[cfg(not(target_os = "macos"))]
    { Err("COMPUTER_MAC_PERMISSION_NOT_APPLICABLE".into()) }
}

#[cfg(any(target_os = "macos", test))]
fn direct_capture_result(captured: bool) -> Result<(), String> {
    if captured { Ok(()) } else { Err("COMPUTER_DIRECT_CAPTURE_UNAVAILABLE".into()) }
}

fn request_tcc_permissions() -> Result<(), String> {
    let status = cua_driver_sdk::request_mac_os_permissions();
    if !status.accessibility {
        // AX's prompt is shown only once. A later user retry must still reach
        // the owning permission pane rather than silently requesting again.
        let result = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .status()
            .map_err(|error| error.to_string())?;
        if !result.success() {
            return Err("COMPUTER_PERMISSION_SETTINGS_UNAVAILABLE".into());
        }
    } else if !status.screen_recording {
        cua_driver_sdk::open_mac_os_screen_recording_settings()
            .map_err(|error| error.to_string())?;
    }
    Ok(())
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
    fn a_failed_explicit_probe_never_reports_granted_consent() {
        assert_eq!(direct_capture_result(false).unwrap_err(), "COMPUTER_DIRECT_CAPTURE_UNAVAILABLE");
        assert!(direct_capture_result(true).is_ok());
    }

    #[test]
    fn permission_projection_keeps_direct_consent_separate_from_tcc() {
        let status = MacPermissions {
            accessibility: true, screen_recording: true, direct_capture_consent: "required",
        };
        let value = serde_json::to_value(status).unwrap();
        assert_eq!(value["accessibility"], true);
        assert_eq!(value["screenRecording"], true);
        assert_eq!(value["directCaptureConsent"], "required");
    }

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
