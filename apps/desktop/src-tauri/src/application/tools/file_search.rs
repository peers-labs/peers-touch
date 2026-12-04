use super::filesystem::bounded_usize;
use super::workspace_file::WorkspaceFile;
use super::workspace_path::resolve_guarded_path;
use super::{required_string, ToolError};
use globset::GlobBuilder;
use regex::RegexBuilder;
use serde_json::{json, Value};
use walkdir::WalkDir;

const VISIT_LIMIT: usize = 10_000;
const INPUT_LIMIT: usize = 16 * 1024 * 1024;
const FILE_LIMIT: usize = 1024 * 1024;
const OUTPUT_LIMIT: usize = 64 * 1024;

/// Established glob/regex implementations supply matching; capability-relative
/// file I/O supplies containment even when directory entries change mid-walk.
pub(super) fn execute(
    arguments: &Value,
    workspace_root: Option<&str>,
    allowed_roots: Option<&[String]>,
    search: bool,
) -> Result<Value, ToolError> {
    let path = arguments.get("path").and_then(Value::as_str).unwrap_or(".");
    let root = resolve_guarded_path(workspace_root, allowed_roots, path)?;
    if !root.is_dir() {
        return Err(ToolError::execution_failed(
            "search path must be a directory",
        ));
    }
    let pattern = required_string(arguments, "pattern").map_err(ToolError::execution_failed)?;
    if pattern.len() > 1024 {
        return Err(ToolError::execution_failed("pattern exceeds 1024 bytes"));
    }
    let limit = bounded_usize(arguments, "limit", 100, 200)?;
    let glob_pattern = if search {
        arguments
            .get("glob")
            .and_then(Value::as_str)
            .unwrap_or("**/*")
    } else {
        &pattern
    };
    if glob_pattern.len() > 1024 {
        return Err(ToolError::execution_failed("glob exceeds 1024 bytes"));
    }
    let glob = GlobBuilder::new(glob_pattern)
        .literal_separator(true)
        .build()
        .map_err(|error| ToolError::execution_failed(format!("invalid glob: {error}")))?
        .compile_matcher();
    let regex = if search {
        Some(
            RegexBuilder::new(&pattern)
                .case_insensitive(arguments.get("case_sensitive") == Some(&Value::Bool(false)))
                .size_limit(1024 * 1024)
                .build()
                .map_err(|error| ToolError::execution_failed(format!("invalid regex: {error}")))?,
        )
    } else {
        None
    };
    let include_hidden = arguments.get("include_hidden") == Some(&Value::Bool(true));
    let walker = WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            entry.depth() == 0
                || (!matches!(name.as_ref(), ".git" | "node_modules" | "target")
                    && (include_hidden || !name.starts_with('.')))
        });
    let mut matches = Vec::new();
    let mut visited = 0;
    let mut skipped = 0;
    let mut input_bytes = 0;
    let mut output_bytes = 0;
    let mut truncated = false;
    for entry in walker {
        visited += 1;
        if visited > VISIT_LIMIT || matches.len() >= limit {
            truncated = true;
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(&root)
            .map_err(|_| ToolError::outside_root("search entry left approved directory"))?;
        if !glob.is_match(relative) {
            continue;
        }
        let Some(relative_text) = relative.to_str() else {
            skipped += 1;
            continue;
        };
        let file = WorkspaceFile::prepare(&root, relative_text, false)?;
        let Some(regex) = &regex else {
            let item = json!({"path": file.locator().display().to_string()});
            let size = item.to_string().len();
            if output_bytes + size > OUTPUT_LIMIT {
                truncated = true;
                break;
            }
            output_bytes += size;
            matches.push(item);
            continue;
        };
        let bytes = match file.bounded_bytes(FILE_LIMIT) {
            Ok(Some(bytes)) => bytes,
            _ => {
                skipped += 1;
                continue;
            }
        };
        input_bytes += bytes.len();
        if input_bytes > INPUT_LIMIT {
            truncated = true;
            break;
        }
        let text = match std::str::from_utf8(&bytes) {
            Ok(text) if !text.contains('\0') => text,
            _ => {
                skipped += 1;
                continue;
            }
        };
        for (index, line) in text.lines().enumerate() {
            if !regex.is_match(line) {
                continue;
            }
            let preview = line.chars().take(512).collect::<String>();
            let item = json!({
                "path": file.locator().display().to_string(), "line": index + 1,
                "text": preview, "text_truncated": preview.len() < line.len(),
            });
            let size = item.to_string().len();
            if matches.len() >= limit || output_bytes + size > OUTPUT_LIMIT {
                truncated = true;
                break;
            }
            output_bytes += size;
            matches.push(item);
        }
        if truncated {
            break;
        }
    }
    Ok(json!({
        "path": root.display().to_string(), "matches": matches,
        "truncated": truncated, "visited": visited, "skipped": skipped,
        "input_bytes": input_bytes, "output_bytes": output_bytes,
    }))
}
