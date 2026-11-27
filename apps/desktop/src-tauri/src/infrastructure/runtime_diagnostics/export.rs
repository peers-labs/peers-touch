use super::recorder::{read_bounded, write_private, FILE_COUNT, FILE_LIMIT};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

/// Offline export works while the original JS/native input thread is unavailable.
/// It copies only this owner's bounded records; ordinary business logs and dumps
/// are excluded. Existing files, symlinks and nested output paths are rejected.
pub fn export_run(source: &Path, destination: &Path) -> Result<Value, String> {
    if source.symlink_metadata().map_err(|e| e.to_string())?.file_type().is_symlink() {
        return Err("diagnostic run directory is a symlink".into());
    }
    let source = source.canonicalize().map_err(|e| e.to_string())?;
    if destination.symlink_metadata().is_ok() { return Err("diagnostic export destination already exists".into()); }
    let parent = destination.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."))
        .canonicalize().map_err(|e| e.to_string())?;
    if parent.starts_with(&source) { return Err("export destination must be outside the run".into()); }
    let manifest_path = source.join("manifest.json");
    let identity: Value = serde_json::from_slice(&read_bounded(&manifest_path, 64 * 1024)?)
        .map_err(|e| e.to_string())?;
    if identity["schemaVersion"] != 1
        || identity["runId"].as_str() != source.file_name().and_then(|n| n.to_str())
    { return Err("diagnostic run identity mismatch".into()); }
    let mut directory = fs::DirBuilder::new();
    #[cfg(unix)] {
        use std::os::unix::fs::DirBuilderExt;
        directory.mode(0o700);
    }
    directory.create(destination).map_err(|e| e.to_string())?;
    let names = std::iter::once("manifest.json".to_owned())
        .chain(std::iter::once("status.json".to_owned()))
        .chain((0..FILE_COUNT).map(|n| format!("timeline-{n}.jsonl")))
        .chain((0..3).map(|n| format!("native-stack-{n}.txt")));
    let mut items = Vec::new();
    for name in names {
        let path = source.join(&name);
        if path.symlink_metadata().is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound) {
            items.push(json!({"name": name, "state": "MISSING", "reason": "not_captured_or_rotated"}));
            continue;
        }
        match read_bounded(&path, FILE_LIMIT) {
            Ok(bytes) => {
                write_private(&destination.join(&name), &bytes).map_err(|e| e.to_string())?;
                items.push(json!({"name": name, "state": "COPIED", "bytes": bytes.len(),
                    "sha256": hex::encode(Sha256::digest(&bytes))}));
            }
            Err(reason) => items.push(json!({"name": name, "state": "FAILED", "reason": reason})),
        }
    }
    let result = json!({"schemaVersion": 1, "identity": identity, "items": items,
        "consistency": "live-files-may-change-during-copy",
        "limits": ["ordinary-business-logs-excluded", "minidump-excluded",
            "station-query-not-included", "not-an-acceptance-proof"]});
    write_private(&destination.join("export.json"), &serde_json::to_vec_pretty(&result).unwrap())
        .map_err(|e| e.to_string())?;
    Ok(result)
}
