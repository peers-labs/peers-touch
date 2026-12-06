use crate::model::agent::{ArtifactResource, ArtifactResourceBody, ArtifactResourceBundle, TurnArtifact};
use crate::application::station_runtime::client::StationClient;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Cursor, Read, Write};

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const BUNDLE_LIMIT: u64 = 16 * 1024 * 1024;

fn relative_path(path: &str) -> bool {
    !path.is_empty() && !path.contains(['\\', '\0', ':']) && !path.starts_with('/')
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

/// Matches the original owner's ordered identity, including its JSON escaping.
fn digest(entry_sha: &str, bundle: &ArtifactResourceBundle) -> String {
    #[derive(Serialize)]
    #[allow(non_snake_case)]
    struct Resource<'a> { Path: &'a str, MIME: &'a str, SHA: &'a str, Size: u64 }
    #[derive(Serialize)]
    #[allow(non_snake_case)]
    struct Identity<'a> { Entry: &'a str, SHA: &'a str, Resources: Option<Vec<Resource<'a>>> }
    let resources = bundle.resources.iter().map(|resource| Resource {
        Path: &resource.path, MIME: &resource.mime_type, SHA: &resource.sha256, Size: resource.size,
    }).collect::<Vec<_>>();
    let encoded = serde_json::to_string(&Identity {
        Entry: &bundle.entry_path, SHA: entry_sha,
        Resources: (!resources.is_empty()).then_some(resources),
    }).expect("plain artifact identity is serializable")
        .replace('&', "\\u0026").replace('<', "\\u003c").replace('>', "\\u003e")
        .replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029");
    hex::encode(Sha256::digest(encoded.as_bytes()))
}

pub(super) fn validate_metadata(artifact: &TurnArtifact) -> Result<(), String> {
    let bundle = artifact.resource_bundle.as_ref().ok_or("HTML original bundle is unavailable")?;
    if artifact.mime_type != "text/html" || artifact.size > FILE_LIMIT
        || !relative_path(&bundle.entry_path) || bundle.resources.len() > 128
        || digest(&artifact.sha256, bundle) != bundle.sha256 {
        return Err("HTML original bundle identity changed".into());
    }
    let mut paths = HashSet::from([bundle.entry_path.as_str()]);
    let mut total = artifact.size;
    for resource in &bundle.resources {
        total = total.checked_add(resource.size).ok_or("HTML original bundle is too large")?;
        if !relative_path(&resource.path) || !paths.insert(&resource.path)
            || resource.name != resource.path.rsplit('/').next().unwrap_or("")
            || resource.size > FILE_LIMIT || total > BUNDLE_LIMIT
            || resource.station_object_ref.is_empty() || resource.mime_type.is_empty() {
            return Err("HTML original dependency is unavailable".into());
        }
    }
    Ok(())
}

fn read_original(station: &StationClient, token: &str, key: &str, size: u64, sha: &str) -> Result<Vec<u8>, String> {
    let reader = station.open_owned_oss_file(token, key, sha, size).map_err(|error| error.to_string())?;
    let mut reader = super::artifact_reader::ArtifactReader::new(reader, size, sha.to_string());
    let mut bytes = Vec::new();
    reader.by_ref().take(FILE_LIMIT + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    // A bounded take must still reach and verify the original EOF.
    if bytes.len() as u64 != size || hex::encode(Sha256::digest(&bytes)) != sha {
        return Err("HTML original bytes changed".into());
    }
    Ok(bytes)
}

pub(super) fn read(
    station: &StationClient, token: &str, artifact: &TurnArtifact,
) -> Result<(Vec<u8>, Vec<ArtifactResourceBody>), String> {
    validate_metadata(artifact)?;
    let key = artifact.locator.as_ref().map(|locator| locator.station_object_ref.as_str())
        .filter(|key| !key.is_empty()).ok_or("HTML original entry is unavailable")?;
    let entry = read_original(station, token, key, artifact.size, &artifact.sha256)?;
    super::artifact_preview::validate_document(&entry)?;
    let mut resources = Vec::new();
    for resource in &artifact.resource_bundle.as_ref().unwrap().resources {
        resources.push(ArtifactResourceBody {
            body: read_original(station, token, &resource.station_object_ref, resource.size, &resource.sha256)?,
            resource: Some(resource.clone()),
        });
    }
    Ok((entry, resources))
}

pub(super) fn archive(
    bundle: &ArtifactResourceBundle, entry: &[u8], resources: &[ArtifactResourceBody],
) -> Result<Vec<u8>, String> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    writer.start_file(&bundle.entry_path, options).map_err(|error| error.to_string())?;
    writer.write_all(entry).map_err(|error| error.to_string())?;
    for original in resources {
        let resource = original.resource.as_ref().ok_or("HTML original dependency metadata is missing")?;
        writer.start_file(&resource.path, options).map_err(|error| error.to_string())?;
        writer.write_all(&original.body).map_err(|error| error.to_string())?;
    }
    writer.finish().map(|cursor| cursor.into_inner()).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_archive_keeps_original_paths_and_all_bytes() {
        let entry = b"<link rel=stylesheet href=../assets/theme.css>";
        let css = b"body{color:red}";
        let resource = ArtifactResource {
            path: "assets/theme.css".into(), name: "theme.css".into(), mime_type: "text/css".into(),
            size: css.len() as u64, sha256: hex::encode(Sha256::digest(css)),
            station_object_ref: "private/css".into(),
        };
        let mut bundle = ArtifactResourceBundle {
            entry_path: "pages/index.html".into(), resources: vec![resource.clone()], ..Default::default()
        };
        let entry_sha = hex::encode(Sha256::digest(entry));
        bundle.sha256 = digest(&entry_sha, &bundle);
        let mut artifact = TurnArtifact {
            size: entry.len() as u64, sha256: entry_sha, mime_type: "text/html".into(),
            resource_bundle: Some(bundle.clone()), ..Default::default()
        };
        validate_metadata(&artifact).unwrap();
        let bytes = archive(&bundle, entry, &[ArtifactResourceBody { resource: Some(resource), body: css.to_vec() }]).unwrap();
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), 2);
        let mut actual = Vec::new();
        zip.by_name("assets/theme.css").unwrap().read_to_end(&mut actual).unwrap();
        assert_eq!(actual, css);
        artifact.resource_bundle.as_mut().unwrap().resources[0].path = "../escape.css".into();
        assert!(validate_metadata(&artifact).is_err());
    }
}
