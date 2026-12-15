//! Plugin source transport port (UEA C1).
//!
//! A source knows how to materialise an immutable revision of a plugin tap into
//! a staging directory. Two transports are implemented:
//!
//! - [`GitTransport`] shells out to the system `git` binary (no libgit2
//!   dependency): clone, optionally check out a pin, resolve the full SHA.
//! - [`LocalTransport`] reads a directory tap directly; its immutable revision
//!   is the content fingerprint of the selected plugin tree.
//!
//! The kernel copies the selected plugin subdirectory into its own staging area
//! before the atomic rename, so transports never need to share a filesystem
//! boundary with the install root.

use std::path::{Path, PathBuf};
use std::process::Command;

use super::error::{FetchedSource, InstallError};
use super::records::SourceKind;

/// Immutable description of where to fetch a tap from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceSpec {
    pub kind: SourceKind,
    /// Git URL or local tap directory.
    pub locator: String,
    /// Branch/tag/commit pin for Git; `None` resolves the default HEAD.
    pub reference: Option<String>,
}

impl SourceSpec {
    pub fn git(locator: impl Into<String>, reference: Option<String>) -> Self {
        Self {
            kind: SourceKind::Git,
            locator: locator.into(),
            reference,
        }
    }

    pub fn local(locator: impl Into<String>) -> Self {
        Self {
            kind: SourceKind::Local,
            locator: locator.into(),
            reference: None,
        }
    }
}

/// Port implemented by every source transport.
pub trait PluginSourceTransport {
    fn fetch(&self, spec: &SourceSpec, staging: &Path) -> Result<FetchedSource, InstallError>;
}

/// Dispatcher over the built-in transports.
pub fn fetch_source(spec: &SourceSpec, staging: &Path) -> Result<FetchedSource, InstallError> {
    match spec.kind {
        SourceKind::Git => GitTransport::new("git").fetch(spec, staging),
        SourceKind::Local => LocalTransport.fetch(spec, staging),
    }
}

/// Git transport using the system binary.
#[derive(Debug, Clone)]
pub struct GitTransport {
    git_program: String,
}

impl GitTransport {
    pub fn new(git_program: impl Into<String>) -> Self {
        Self {
            git_program: git_program.into(),
        }
    }

    fn run(&self, args: &[&str], cwd: Option<&Path>) -> Result<std::process::Output, InstallError> {
        let mut command = Command::new(&self.git_program);
        command.args(args);
        if let Some(dir) = cwd {
            command.current_dir(dir);
        }
        command.output().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                InstallError::GitMissing {
                    detail: format!("{} not found on PATH", self.git_program),
                }
            } else {
                InstallError::FetchFailed {
                    phase: "spawn",
                    detail: error.to_string(),
                }
            }
        })
    }

    fn ensure_available(&self) -> Result<(), InstallError> {
        let output = self.run(&["--version"], None)?;
        if !output.status.success() {
            return Err(InstallError::GitMissing {
                detail: "git --version exited non-zero".to_string(),
            });
        }
        Ok(())
    }
}

impl PluginSourceTransport for GitTransport {
    fn fetch(&self, spec: &SourceSpec, staging: &Path) -> Result<FetchedSource, InstallError> {
        if spec.locator.trim().is_empty() {
            return Err(InstallError::InvalidRequest {
                detail: "git source locator is empty".to_string(),
            });
        }
        self.ensure_available()?;

        let tap_dir = staging.join("tap");
        let clone = self.run(
            &[
                "clone",
                "--quiet",
                "--",
                &spec.locator,
                &tap_dir.to_string_lossy(),
            ],
            None,
        )?;
        if !clone.status.success() {
            return Err(InstallError::SourceUnavailable {
                locator: spec.locator.clone(),
                detail: truncate_stderr(&clone.stderr),
            });
        }

        if let Some(reference) = spec
            .reference
            .as_deref()
            .filter(|value| !value.trim().is_empty())
        {
            let checkout = self.run(&["checkout", "--quiet", reference], Some(&tap_dir))?;
            if !checkout.status.success() {
                return Err(InstallError::FetchFailed {
                    phase: "checkout",
                    detail: format!(
                        "cannot resolve reference {reference:?}: {}",
                        truncate_stderr(&checkout.stderr)
                    ),
                });
            }
        }

        let rev_parse = self.run(&["rev-parse", "HEAD"], Some(&tap_dir))?;
        if !rev_parse.status.success() {
            return Err(InstallError::FetchFailed {
                phase: "revision",
                detail: truncate_stderr(&rev_parse.stderr),
            });
        }
        let revision = String::from_utf8_lossy(&rev_parse.stdout)
            .trim()
            .to_string();
        if revision.is_empty() {
            return Err(InstallError::FetchFailed {
                phase: "revision",
                detail: "git rev-parse HEAD returned empty".to_string(),
            });
        }

        Ok(FetchedSource { revision, tap_dir })
    }
}

/// Local directory transport. The tap directory is used read-only; the kernel
/// copies the selected plugin subtree into its staging area.
#[derive(Debug, Clone, Default)]
pub struct LocalTransport;

impl PluginSourceTransport for LocalTransport {
    fn fetch(&self, spec: &SourceSpec, _staging: &Path) -> Result<FetchedSource, InstallError> {
        let tap_dir = PathBuf::from(&spec.locator);
        let metadata = std::fs::metadata(&tap_dir).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                InstallError::SourceUnavailable {
                    locator: spec.locator.clone(),
                    detail: "local source directory does not exist".to_string(),
                }
            } else {
                InstallError::Io {
                    detail: format!("cannot stat local source {}: {error}", tap_dir.display()),
                }
            }
        })?;
        if !metadata.is_dir() {
            return Err(InstallError::SourceUnavailable {
                locator: spec.locator.clone(),
                detail: "local source path is not a directory".to_string(),
            });
        }
        // The immutable revision of a plain directory is computed from the
        // selected plugin tree by the kernel; use a stable placeholder here and
        // let the kernel substitute the content fingerprint.
        Ok(FetchedSource {
            revision: String::new(),
            tap_dir,
        })
    }
}

fn truncate_stderr(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes).trim().to_string();
    if text.len() > 512 {
        format!("{}…", &text[..512])
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let dir = std::env::temp_dir().join(format!(
                "pt-extensibility-source-{label}-{}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn git(args: &[&str], cwd: &Path) {
        let status = Command::new("git")
            .args(args)
            .current_dir(cwd)
            .status()
            .expect("git binary");
        assert!(
            status.success(),
            "git {:?} failed in {}",
            args,
            cwd.display()
        );
    }

    fn build_git_tap() -> TempDir {
        let tap = TempDir::new("tap");
        git(&["init", "-q"], tap.path());
        git(
            &["config", "user.email", "agent@example.invalid"],
            tap.path(),
        );
        git(&["config", "user.name", "Agent Test"], tap.path());
        let plugin_dir = tap.path().join("applets/peers.hello");
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::write(
            plugin_dir.join("plugin.json"),
            br#"{"schema":"peers.plugin/v1","id":"peers.hello","type":"applet","name":"Hello","version":"0.1.0"}"#,
        )
        .unwrap();
        git(&["add", "."], tap.path());
        git(&["commit", "-qm", "hello"], tap.path());
        tap
    }

    #[test]
    fn git_transport_clones_and_resolves_sha() {
        let tap = build_git_tap();
        let staging = TempDir::new("staging");
        let transport = GitTransport::new("git");
        let fetched = transport
            .fetch(
                &SourceSpec::git(tap.path().to_string_lossy(), None),
                staging.path(),
            )
            .unwrap();
        assert_eq!(fetched.revision.len(), 40);
        assert!(fetched
            .tap_dir
            .join("applets/peers.hello/plugin.json")
            .exists());
    }

    #[test]
    fn git_transport_classifies_missing_binary() {
        let staging = TempDir::new("staging");
        let transport = GitTransport::new("/nonexistent/pt-git-binary");
        let error = transport
            .fetch(
                &SourceSpec::git("https://example.invalid/x.git", None),
                staging.path(),
            )
            .unwrap_err();
        assert!(matches!(error, InstallError::GitMissing { .. }));
    }

    #[test]
    fn git_transport_classifies_unreachable_source() {
        let staging = TempDir::new("staging");
        let transport = GitTransport::new("git");
        let error = transport
            .fetch(
                &SourceSpec::git("/nonexistent/does-not-exist-tap", None),
                staging.path(),
            )
            .unwrap_err();
        assert!(matches!(error, InstallError::SourceUnavailable { .. }));
    }

    #[test]
    fn local_transport_requires_existing_directory() {
        let staging = TempDir::new("staging");
        let error =
            fetch_source(&SourceSpec::local("/nonexistent/tap"), staging.path()).unwrap_err();
        assert!(matches!(error, InstallError::SourceUnavailable { .. }));
    }
}
