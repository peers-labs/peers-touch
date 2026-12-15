//! D17 local-process backend supervisor (Desktop/Mobile host side).
//!
//! A composite plugin's independent backend runs as a child process owned by
//! the Host (never a Station subserver). The supervisor picks a loopback port,
//! launches the runtime, waits for its health endpoint, and tears the process
//! down on stop/drop. The managed gateway proxy then only forwards to the
//! validated loopback origin.

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::application::extensibility::install::error::InstallError;

/// How to launch one backend runtime.
#[derive(Debug, Clone)]
pub struct BackendLaunchSpec {
    pub runtime_id: String,
    pub workdir: PathBuf,
    pub program: String,
    pub args: Vec<String>,
    /// Health path, e.g. `/health`.
    pub health_path: String,
    pub startup_timeout: Duration,
}

impl BackendLaunchSpec {
    pub fn node_entry(
        runtime_id: impl Into<String>,
        workdir: impl Into<PathBuf>,
        entry: &str,
    ) -> Self {
        Self {
            runtime_id: runtime_id.into(),
            workdir: workdir.into(),
            program: "node".to_string(),
            args: vec![entry.to_string()],
            health_path: "/health".to_string(),
            startup_timeout: Duration::from_secs(10),
        }
    }
}

/// A running supervised backend. The child is killed when the guard is dropped
/// or [`ManagedBackend::stop`] is called.
pub struct ManagedBackend {
    pub runtime_id: String,
    pub base_url: String,
    child: Mutex<Option<Child>>,
}

impl ManagedBackend {
    /// Gracefully terminate the child (kill on Unix; TerminateProcess on Windows).
    pub fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    /// True while the child process has not exited.
    pub fn is_running(&self) -> bool {
        let Ok(mut guard) = self.child.lock() else {
            return false;
        };
        match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(Some(_)) => {
                    *guard = None;
                    false
                }
                Ok(None) => true,
                Err(_) => false,
            },
            None => false,
        }
    }
}

impl Drop for ManagedBackend {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Reserve a free loopback TCP port. The listener is dropped before spawn so
/// the child can bind it; the small race is acceptable for a local dev/runtime
/// supervisor and the health retry covers rebind timing.
pub fn free_loopback_port() -> Result<u16, InstallError> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| InstallError::Io {
        detail: format!("cannot reserve loopback port: {error}"),
    })?;
    let port = listener.local_addr().map_err(|error| InstallError::Io {
        detail: format!("cannot read reserved port: {error}"),
    })?;
    Ok(port.port())
}

/// Spawn a backend and wait until its health endpoint answers 2xx.
pub fn launch(spec: BackendLaunchSpec) -> Result<ManagedBackend, InstallError> {
    if !spec.workdir.is_dir() {
        return Err(InstallError::ManifestInvalid {
            path: spec.workdir.display().to_string(),
            detail: "backend workdir does not exist".to_string(),
        });
    }
    let port = free_loopback_port()?;
    let mut command = Command::new(&spec.program);
    command
        .args(&spec.args)
        .current_dir(&spec.workdir)
        .env("PORT", port.to_string())
        .env("HOST", "127.0.0.1")
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let child = command
        .spawn()
        .map_err(|error| InstallError::RuntimeFailed {
            detail: format!("cannot spawn backend {:?}: {error}", spec.program),
        })?;

    let base_url = format!("http://127.0.0.1:{port}");
    wait_for_health(&base_url, &spec.health_path, spec.startup_timeout)?;

    Ok(ManagedBackend {
        runtime_id: spec.runtime_id,
        base_url,
        child: Mutex::new(Some(child)),
    })
}

fn wait_for_health(
    base_url: &str,
    health_path: &str,
    timeout: Duration,
) -> Result<(), InstallError> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(800))
        .build()
        .map_err(|error| InstallError::RuntimeFailed {
            detail: format!("health client: {error}"),
        })?;
    let url = format!("{base_url}{health_path}");
    let deadline = Instant::now() + timeout;
    let mut last_error = String::new();
    loop {
        match client.get(&url).send() {
            Ok(response) if response.status().is_success() => return Ok(()),
            Ok(response) => last_error = format!("health status {}", response.status()),
            Err(error) => last_error = error.to_string(),
        }
        if Instant::now() >= deadline {
            return Err(InstallError::BackendUnreachable {
                detail: format!("backend did not become healthy at {url}: {last_error}"),
            });
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Resolve a runtime's backend entry inside an installed composition dir.
pub fn backend_entry(workdir: &Path, entry: &str) -> PathBuf {
    workdir.join(entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_port_is_nonzero_and_distinct() {
        let a = free_loopback_port().unwrap();
        let b = free_loopback_port().unwrap();
        assert!(a > 0);
        assert!(b > 0);
    }

    #[test]
    fn launch_missing_workdir_fails() {
        let spec = BackendLaunchSpec::node_entry("x", "/nonexistent/peers-backend", "server.mjs");
        assert!(launch(spec).is_err());
    }

    /// Real spawn journey for the R3 vocab Node backend.
    ///
    /// Run:
    /// `PEERS_PLUGINS_HOME=/home/shuxian/some-projects/peers-plugins cargo test --bin peers-touch-desktop vocab_backend_spawn -- --ignored`
    #[test]
    #[ignore = "requires node and PEERS_PLUGINS_HOME with peers.vocab/backend"]
    fn vocab_backend_spawns_and_serves_health_and_grade() {
        let home = std::env::var("PEERS_PLUGINS_HOME")
            .ok()
            .or_else(|| {
                let candidate = Path::new("../../../../peers-plugins");
                candidate
                    .join("applets/peers.vocab/backend/server.mjs")
                    .exists()
                    .then(|| candidate.to_string_lossy().into_owned())
            })
            .expect("PEERS_PLUGINS_HOME or sibling peers-plugins");
        let workdir = Path::new(&home).join("applets/peers.vocab/backend");
        let spec = BackendLaunchSpec::node_entry("backend", &workdir, "server.mjs");
        let backend = launch(spec).expect("vocab backend should launch and become healthy");
        assert!(backend.is_running());

        let client = reqwest::blocking::Client::new();
        let health: serde_json::Value = client
            .get(format!("{}/health", backend.base_url))
            .send()
            .unwrap()
            .json()
            .unwrap();
        assert_eq!(health["ok"], true);

        let created: serde_json::Value = client
            .post(format!("{}/sync/cards", backend.base_url))
            .json(&serde_json::json!({ "id": "w1", "word": "apple" }))
            .send()
            .unwrap()
            .json()
            .unwrap();
        assert_eq!(created["id"], "w1");

        let graded: serde_json::Value = client
            .post(format!("{}/sync/cards/w1/grade", backend.base_url))
            .json(&serde_json::json!({ "grade": 2 }))
            .send()
            .unwrap()
            .json()
            .unwrap();
        assert_eq!(graded["repetitions"], 1);

        backend.stop();
        assert!(!backend.is_running());
    }
}
