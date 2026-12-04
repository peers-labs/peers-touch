//! Development-only shared-console borrowing from the existing Runtime Cell.
use std::fs::File;
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use sha2::{Digest, Sha256};

pub(crate) fn require_live_console() -> Result<(), String> {
    if std::env::var("PT_ACCEPTANCE_DESKTOP_INPUT_MODE").ok().as_deref()
        != Some("exclusive-native-input")
    {
        return Err("native activation requires exclusive input".into());
    }
    if std::env::var("PT_ACCEPTANCE_DESKTOP_INPUT_ISOLATION").ok().as_deref()
        == Some("isolated-gui-session")
    {
        return Ok(());
    }
    if std::env::var("PT_ACCEPTANCE_EXECUTION_POLICY").ok().as_deref() != Some("development")
        || std::env::var("PT_ACCEPTANCE_DESKTOP_OPERATOR_AUTHORIZATION")
            .map_or(true, |value| value.trim().is_empty())
    {
        return Err("shared native input requires explicit development authorization".into());
    }
    let raw = std::env::var("PT_ACCEPTANCE_DESKTOP_CONSOLE_LEASE_REF")
        .map_err(|_| "native console lease is missing")?;
    let reference: serde_json::Value = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    let mut hostname = [0u8; 256];
    // Host and effective user identify the same physical console as Core.
    if unsafe { libc::gethostname(hostname.as_mut_ptr().cast(), hostname.len()) } != 0 {
        return Err("native console host cannot be resolved".into());
    }
    let end = hostname.iter().position(|byte| *byte == 0).unwrap_or(hostname.len());
    let host = std::str::from_utf8(&hostname[..end]).map_err(|error| error.to_string())?;
    let uid = unsafe { libc::getuid() };
    let digest = format!("{:x}", Sha256::digest(format!("{host}:{uid}").as_bytes()));
    let resource = format!("macos-gui-session-{}", &digest[..16]);
    if reference["resource"].as_str() != Some(&resource) {
        return Err("native console lease belongs to another resource".into());
    }
    let file = File::open(format!("/tmp/peers-touch-console-leases/{resource}.lock"))
        .map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    let stored: serde_json::Value = serde_json::from_reader(&file).map_err(|error| error.to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| error.to_string())?.as_secs_f64();
    let pid = reference["pid"].as_i64().and_then(|value| i32::try_from(value).ok())
        .filter(|pid| *pid > 0).ok_or("native console holder is invalid")?;
    if stored["reference"] != reference || stored["state"].as_str() != Some("ACTIVE")
        || reference["device"].as_u64() != Some(metadata.dev())
        || reference["inode"].as_u64() != Some(metadata.ino())
        || reference["expiresAt"].as_f64().is_none_or(|expiry| expiry <= now)
        || unsafe { libc::kill(pid, 0) } != 0
    {
        return Err("native console ownership changed or expired".into());
    }
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_UN) };
        return Err("native console lease was released".into());
    }
    if std::io::Error::last_os_error().kind() != std::io::ErrorKind::WouldBlock {
        return Err("native console lock cannot be verified".into());
    }
    Ok(())
}
