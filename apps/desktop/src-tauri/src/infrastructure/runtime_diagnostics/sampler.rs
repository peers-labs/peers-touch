use super::recorder::FILE_LIMIT;
use std::{path::Path, time::{Duration, Instant}};

/// Use the platform's existing sampler, never a new resident helper process.
/// Samples contain stacks and process metadata, not a memory minidump.
pub fn sample_current_process(destination: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")] {
        use std::{os::unix::process::CommandExt, process::{Command, Stdio}};
        super::recorder::write_private(destination, &[]).map_err(|e| e.to_string())?;
        let mut command = Command::new("/usr/bin/sample");
        // For a live hang, sample first and symbolize afterwards. -mayDie reads
        // symbols before sampling and can miss a bounded fault in a debug image.
        command.args([std::process::id().to_string(), "1".into(), "10".into(),
                "-file".into(), destination.display().to_string()])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        // Bound disk use while sample writes, rather than deleting an oversized
        // result only after it has consumed space. setrlimit is async-signal-safe.
        unsafe {
            command.pre_exec(|| {
                let limit = libc::rlimit { rlim_cur: FILE_LIMIT, rlim_max: FILE_LIMIT };
                if libc::setrlimit(libc::RLIMIT_FSIZE, &limit) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let mut child = command.spawn().map_err(|e| {
            let _ = std::fs::remove_file(destination);
            format!("platform sample unavailable: {e}")
        })?;
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match child.try_wait().map_err(|e| e.to_string())? {
                Some(status) => {
                    if !status.success() {
                        let _ = std::fs::remove_file(destination);
                        return Err(format!("platform sample failed: {status}"));
                    }
                    let metadata = destination.symlink_metadata().map_err(|e| e.to_string())?;
                    if !metadata.is_file() || metadata.len() > FILE_LIMIT {
                        let _ = std::fs::remove_file(destination);
                        return Err("platform sample exceeded its file budget".into());
                    }
                    #[cfg(unix)] {
                        use std::os::unix::fs::PermissionsExt;
                        std::fs::set_permissions(destination, std::fs::Permissions::from_mode(0o600))
                            .map_err(|e| e.to_string())?;
                    }
                    return Ok(());
                }
                None if Instant::now() >= deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = std::fs::remove_file(destination);
                    return Err("platform sample exceeded its deadline".into());
                }
                None => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    }
    #[cfg(not(target_os = "macos"))] {
        let _ = (destination, FILE_LIMIT, Duration::ZERO, Instant::now());
        Err("native stack sampling is unsupported on this platform".into())
    }
}
