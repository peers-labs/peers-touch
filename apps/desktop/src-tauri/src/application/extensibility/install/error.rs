//! Classified install-kernel errors.
//!
//! The kernel never panics on environmental failure. Each variant carries the
//! context needed to diagnose the failure (`operation`, source locator, root
//! cause) and a stable `kind` code that later milestones map onto the
//! `ExtensibilityErrorCode` proto range without reclassifying at the boundary.

use std::path::PathBuf;

#[derive(Debug)]
pub enum InstallError {
    /// The `git` executable is unavailable on PATH.
    GitMissing { detail: String },
    /// The source could not be reached or cloned (network/auth/URL).
    SourceUnavailable { locator: String, detail: String },
    /// A transport phase failed after clone (checkout/revision resolution).
    FetchFailed { phase: &'static str, detail: String },
    /// The manifest or package tree failed validation.
    ManifestInvalid { path: String, detail: String },
    /// Materialised tree fingerprint did not match the recorded value.
    Integrity { detail: String },
    /// A manifest signature/trust-anchor check failed.
    SignatureInvalid { detail: String },
    /// The request itself is malformed (empty locator, traversal subdir, …).
    InvalidRequest { detail: String },
    /// The requested source/installation does not exist.
    NotFound { detail: String },
    /// A conflicting state prevents the operation.
    Conflict { detail: String },
    /// Filesystem failure.
    Io { detail: String },
    /// The records store could not be read/written/parsed.
    Records { detail: String },
    /// A plugin runtime/backend process failed to spawn or run.
    RuntimeFailed { detail: String },
    /// A plugin backend did not become healthy / is unreachable.
    BackendUnreachable { detail: String },
}

impl InstallError {
    /// Stable snake-case classification used in logs and future error mapping.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::GitMissing { .. } => "git_missing",
            Self::SourceUnavailable { .. } => "source_unavailable",
            Self::FetchFailed { .. } => "fetch_failed",
            Self::ManifestInvalid { .. } => "manifest_invalid",
            Self::Integrity { .. } => "integrity_mismatch",
            Self::SignatureInvalid { .. } => "signature_invalid",
            Self::InvalidRequest { .. } => "invalid_request",
            Self::NotFound { .. } => "not_found",
            Self::Conflict { .. } => "conflict",
            Self::Io { .. } => "io",
            Self::Records { .. } => "records",
            Self::RuntimeFailed { .. } => "runtime_failed",
            Self::BackendUnreachable { .. } => "backend_unreachable",
        }
    }
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::GitMissing { detail } => write!(f, "git is unavailable: {detail}"),
            Self::SourceUnavailable { locator, detail } => {
                write!(f, "plugin source unavailable ({locator}): {detail}")
            }
            Self::FetchFailed { phase, detail } => {
                write!(f, "plugin fetch failed at {phase}: {detail}")
            }
            Self::ManifestInvalid { path, detail } => {
                write!(f, "invalid plugin manifest {path}: {detail}")
            }
            Self::Integrity { detail } => write!(f, "plugin integrity check failed: {detail}"),
            Self::SignatureInvalid { detail } => {
                write!(f, "plugin manifest signature verification failed: {detail}")
            }
            Self::InvalidRequest { detail } => write!(f, "invalid install request: {detail}"),
            Self::NotFound { detail } => write!(f, "plugin not found: {detail}"),
            Self::Conflict { detail } => write!(f, "plugin install conflict: {detail}"),
            Self::Io { detail } => write!(f, "plugin install I/O error: {detail}"),
            Self::Records { detail } => write!(f, "plugin records error: {detail}"),
            Self::RuntimeFailed { detail } => write!(f, "plugin runtime failed: {detail}"),
            Self::BackendUnreachable { detail } => {
                write!(f, "plugin backend unreachable: {detail}")
            }
        }
    }
}

impl std::error::Error for InstallError {}

impl From<crate::application::extensibility::install::records::PluginSourceError> for InstallError {
    fn from(error: crate::application::extensibility::install::records::PluginSourceError) -> Self {
        use crate::application::extensibility::install::records::PluginSourceError as E;
        match error {
            E::Io(detail) | E::Parse(detail) => Self::Records { detail },
            E::Invalid(detail) => Self::InvalidRequest { detail },
            E::NotFound(detail) => Self::NotFound { detail },
            E::Conflict(detail) => Self::Conflict { detail },
        }
    }
}

/// Where a source tree was materialised and which immutable revision it is.
#[derive(Debug, Clone)]
pub struct FetchedSource {
    pub revision: String,
    pub tap_dir: PathBuf,
}
