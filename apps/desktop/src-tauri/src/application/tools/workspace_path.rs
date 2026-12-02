use super::ToolError;
use std::path::{Path, PathBuf};

pub(super) fn resolve_guarded_path(
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    path: &str,
) -> Result<PathBuf, ToolError> {
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let candidate = Path::new(path);
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        base.join(candidate)
    };
    let normalized = joined
        .canonicalize()
        .map_err(|error| ToolError::execution_failed(format!("failed to resolve path: {error}")))?;
    let allowed = approved_roots(&base, allowed_roots).map_err(ToolError::execution_failed)?;
    if !allowed.iter().any(|root| normalized.starts_with(root)) {
        return Err(ToolError::outside_root(
            "path is outside the approved Agent access roots",
        ));
    }
    Ok(normalized)
}

fn approved_roots(base: &Path, allowed_roots: Option<&[String]>) -> Result<Vec<PathBuf>, String> {
    let mut roots = vec![base.to_path_buf()];
    if let Some(extra_roots) = allowed_roots {
        for raw in extra_roots {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let root = Path::new(trimmed)
                .canonicalize()
                .map_err(|error| format!("failed to resolve allowed root '{trimmed}': {error}"))?;
            roots.push(root);
        }
    }
    roots.sort();
    roots.dedup();
    Ok(roots)
}

/// Resolve the working directory for a persistent terminal session (TW-D5):
/// it must live inside the granted workspace roots, defaulting to the
/// workspace root itself. Terminal sessions are not allowed to anchor an
/// interactive shell outside the approved roots.
pub(crate) fn resolve_terminal_cwd(
    workspace_root: Option<&str>,
    cwd: Option<&str>,
    allowed_roots: Option<&[String]>,
) -> Result<PathBuf, ToolError> {
    let base = workspace_base(workspace_root).map_err(ToolError::execution_failed)?;
    let target = match cwd.map(str::trim).filter(|value| !value.is_empty()) {
        Some(raw) => {
            let candidate = Path::new(raw);
            if candidate.is_absolute() {
                candidate.to_path_buf()
            } else {
                base.join(candidate)
            }
        }
        None => base.clone(),
    };
    let normalized = target
        .canonicalize()
        .map_err(|error| ToolError::execution_failed(format!("failed to resolve cwd: {error}")))?;
    let allowed = approved_roots(&base, allowed_roots).map_err(ToolError::execution_failed)?;
    if !allowed.iter().any(|root| normalized.starts_with(root)) {
        return Err(ToolError::outside_root(
            "terminal cwd is outside the approved Agent access roots",
        ));
    }
    Ok(normalized)
}

pub(super) fn workspace_base(workspace_root: Option<&str>) -> Result<PathBuf, String> {
    let raw = workspace_root
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "workspace_root is required for local workspace tools".to_string())?;
    raw.canonicalize()
        .map_err(|error| format!("failed to resolve workspace root: {error}"))
}
