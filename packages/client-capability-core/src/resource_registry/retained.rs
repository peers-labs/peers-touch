use super::*;
use crate::control::ToolOutputCapture;
use crate::proto::ToolArtifactRole;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, Read};
use std::sync::Mutex;

/// One bounded range at a time; EOF is accepted only after original digest
/// verification. Multipart uploads consume this same registry-owned reader.
pub struct ToolArtifactReader {
    registry: ResourceRegistry,
    artifact: LocalArtifact,
    offset: u64,
    digest: Sha256,
}

impl Read for ToolArtifactReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        if self.offset == self.artifact.size {
            if hex::encode(self.digest.clone().finalize()) != self.artifact.sha256 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "CLIENT_TOOL_ARTIFACT_INTEGRITY_MISMATCH",
                ));
            }
            return Ok(0);
        }
        let bytes = self
            .registry
            .read_tool_artifact_range(&self.artifact, self.offset, buffer.len().min(64 * 1024))
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
        buffer[..bytes.len()].copy_from_slice(&bytes);
        self.offset += bytes.len() as u64;
        self.digest.update(&bytes);
        Ok(bytes.len())
    }
}

/// Incremental bytes live in the existing actor/device L2 registry. Metadata
/// is published only after the final digest is known, then becomes immutable.
struct ArtifactWriter {
    registry: ResourceRegistry,
    artifact: LocalArtifact,
    digest: Sha256,
    complete: bool,
}

impl ArtifactWriter {
    fn new(
        registry: &ResourceRegistry,
        name: &str,
        mime: &str,
        source: ToolArtifactSource,
    ) -> Result<Self, String> {
        registry.validate_tool_source(&source)?;
        let id = format!("artifact_{}", ulid::Ulid::new());
        registry.connection()?.execute(
            "INSERT INTO client_artifact_writes(artifact_ref,actor_ptid,device_id,name,mime_type,tool_source)
             VALUES (?1,?2,?3,?4,?5,?6)",
            params![id, registry.actor_ptid, registry.device_id, name, mime, source.encode_to_vec()],
        ).map_err(|error| format!("retain original tool write source: {error}"))?;
        Ok(Self {
            registry: registry.clone(),
            artifact: LocalArtifact {
                locator: format!("registry:{id}"),
                artifact_ref: id,
                name: name.to_string(),
                sha256: String::new(),
                size: 0,
                mime_type: mime.to_string(),
                browser_source: None,
                tool_source: Some(source),
            },
            digest: Sha256::new(),
            complete: false,
        })
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty() {
            return Ok(());
        }
        self.registry.connection()?.execute(
            "INSERT INTO client_artifact_chunks(artifact_ref,actor_ptid,device_id,byte_offset,content)
             VALUES (?1,?2,?3,?4,?5)",
            params![self.artifact.artifact_ref, self.registry.actor_ptid, self.registry.device_id, self.artifact.size, bytes],
        ).map_err(|error| format!("retain original tool bytes: {error}"))?;
        self.digest.update(bytes);
        self.artifact.size = self
            .artifact
            .size
            .checked_add(bytes.len() as u64)
            .ok_or("CLIENT_ARTIFACT_SIZE_OVERFLOW")?;
        Ok(())
    }

    fn finish(mut self) -> Result<LocalArtifact, String> {
        self.artifact.sha256 = hex::encode(self.digest.clone().finalize());
        self.registry.register_artifact(&self.artifact)?;
        self.complete = true;
        self.registry
            .finish_tool_write(&self.artifact.artifact_ref)?;
        Ok(self.artifact.clone())
    }
}

impl Drop for ArtifactWriter {
    fn drop(&mut self) {
        if !self.complete {
            if let Ok(mut connection) = self.registry.connection() {
                if let Ok(tx) = connection.transaction() {
                    let discarded = tx.execute(
                        "DELETE FROM client_artifact_chunks WHERE artifact_ref=?1 AND actor_ptid=?2 AND device_id=?3",
                        params![self.artifact.artifact_ref, self.registry.actor_ptid, self.registry.device_id],
                    ).and_then(|_| tx.execute(
                        "DELETE FROM client_artifact_writes WHERE artifact_ref=?1 AND actor_ptid=?2 AND device_id=?3",
                        params![self.artifact.artifact_ref, self.registry.actor_ptid, self.registry.device_id],
                    ));
                    if discarded.is_ok() {
                        let _ = tx.commit();
                    }
                }
            }
        }
    }
}

impl ResourceRegistry {
    fn finish_tool_write(&self, reference: &str) -> Result<(), String> {
        self.connection()?.execute(
            "DELETE FROM client_artifact_writes WHERE artifact_ref=?1 AND actor_ptid=?2 AND device_id=?3",
            params![reference, self.actor_ptid, self.device_id],
        ).map(|_| ()).map_err(|error| format!("finish original tool write: {error}"))
    }

    /// Called only by the original receipt ledger's interrupted-execution
    /// recovery. Opening a registry or reading a page never finalizes a writer.
    pub fn recover_tool_artifacts(
        &self,
        scope: &ToolArtifactSource,
    ) -> Result<Vec<LocalArtifact>, String> {
        self.validate_tool_source(scope)?;
        let connection = self.connection()?;
        for role in [
            ToolArtifactRole::Output,
            ToolArtifactRole::Stdout,
            ToolArtifactRole::Stderr,
            ToolArtifactRole::Before,
            ToolArtifactRole::After,
            ToolArtifactRole::McpResource,
        ] {
            let mut source = scope.clone();
            source.role = role as i32;
            let encoded = source.encode_to_vec();
            let mut pending = connection
                .prepare(
                    "SELECT artifact_ref,name,mime_type FROM client_artifact_writes
                 WHERE actor_ptid=?1 AND device_id=?2 AND tool_source=?3 ORDER BY artifact_ref",
                )
                .map_err(|error| format!("load interrupted tool writes: {error}"))?;
            let rows = pending
                .query_map(params![self.actor_ptid, self.device_id, encoded], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .map_err(|error| format!("load interrupted tool writes: {error}"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| format!("load interrupted tool writes: {error}"))?;
            drop(pending);
            for (reference, name, mime_type) in rows {
                let mut chunks = connection.prepare(
                    "SELECT byte_offset,content FROM client_artifact_chunks WHERE artifact_ref=?1
                     AND actor_ptid=?2 AND device_id=?3 ORDER BY byte_offset",
                ).map_err(|error| format!("read interrupted tool bytes: {error}"))?;
                let rows = chunks
                    .query_map(params![reference, self.actor_ptid, self.device_id], |row| {
                        Ok((row.get::<_, u64>(0)?, row.get::<_, Vec<u8>>(1)?))
                    })
                    .map_err(|error| format!("read interrupted tool bytes: {error}"))?;
                let mut digest = Sha256::new();
                let mut size = 0u64;
                for row in rows {
                    let (offset, bytes) =
                        row.map_err(|error| format!("read interrupted tool bytes: {error}"))?;
                    if offset != size {
                        return Err("CLIENT_TOOL_ARTIFACT_INTEGRITY_MISMATCH".into());
                    }
                    digest.update(&bytes);
                    size = size
                        .checked_add(bytes.len() as u64)
                        .ok_or("CLIENT_ARTIFACT_SIZE_OVERFLOW")?;
                }
                let artifact = LocalArtifact {
                    locator: format!("registry:{reference}"),
                    artifact_ref: reference,
                    name,
                    mime_type,
                    size,
                    sha256: hex::encode(digest.finalize()),
                    tool_source: Some(source.clone()),
                    browser_source: None,
                };
                self.register_artifact(&artifact)?;
                self.finish_tool_write(&artifact.artifact_ref)?;
            }
        }
        self.retained_tool_artifacts(scope)
    }

    /// Reads finalized immutable resources only; live drafts are never finalized.
    pub fn retained_tool_artifacts(
        &self,
        scope: &ToolArtifactSource,
    ) -> Result<Vec<LocalArtifact>, String> {
        self.validate_tool_source(scope)?;
        let connection = self.connection()?;
        let mut artifacts = Vec::new();
        for role in [
            ToolArtifactRole::Output,
            ToolArtifactRole::Stdout,
            ToolArtifactRole::Stderr,
            ToolArtifactRole::Before,
            ToolArtifactRole::After,
            ToolArtifactRole::McpResource,
        ] {
            let mut source = scope.clone();
            source.role = role as i32;
            let encoded = source.encode_to_vec();
            let mut published = connection
                .prepare(
                    "SELECT artifact_ref FROM client_artifact_refs WHERE actor_ptid=?1
                 AND device_id=?2 AND tool_source=?3 ORDER BY artifact_ref",
                )
                .map_err(|error| format!("read recovered tool resources: {error}"))?;
            let references = published
                .query_map(params![self.actor_ptid, self.device_id, encoded], |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|error| format!("read recovered tool resources: {error}"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| format!("read recovered tool resources: {error}"))?;
            for reference in references {
                let artifact = self.resolve_artifact(&reference)?;
                self.verify_tool_artifact(&artifact)?;
                artifacts.push(artifact);
            }
        }
        Ok(artifacts)
    }

    fn validate_tool_source(&self, source: &ToolArtifactSource) -> Result<(), String> {
        if source.device_id != self.device_id
            || source.conversation_id.is_empty()
            || source.turn_id.is_empty()
            || source.attempt_id.is_empty()
            || source.tool_call_id.is_empty()
            || source.request_id.is_empty()
            || source.capability_session_id.is_empty()
            || source.fencing_token == 0
            || ToolArtifactRole::try_from(source.role)
                .ok()
                .is_none_or(|role| role == ToolArtifactRole::Unspecified)
        {
            return Err("CLIENT_TOOL_ARTIFACT_SOURCE_INVALID".into());
        }
        Ok(())
    }

    pub fn store_tool_artifact(
        &self,
        bytes: &[u8],
        name: &str,
        mime: &str,
        source: ToolArtifactSource,
    ) -> Result<LocalArtifact, String> {
        if super::media::is_preview_media(mime) {
            super::media::validate_preview_media(bytes, mime)?;
        }
        let mut writer = ArtifactWriter::new(self, name, mime, source)?;
        for chunk in bytes.chunks(16 * 1024) {
            writer.append(chunk)?;
        }
        writer.finish()
    }

    /// Cursor is a byte offset in this immutable version, not a path or grant.
    pub fn read_tool_artifact_range(
        &self,
        artifact: &LocalArtifact,
        offset: u64,
        limit: usize,
    ) -> Result<Vec<u8>, String> {
        if self.resolve_artifact(&artifact.artifact_ref)? != *artifact
            || artifact.locator != format!("registry:{}", artifact.artifact_ref)
        {
            return Err("CLIENT_TOOL_ARTIFACT_SOURCE_MISMATCH".into());
        }
        self.validate_tool_source(
            artifact
                .tool_source
                .as_ref()
                .ok_or("CLIENT_TOOL_ARTIFACT_SOURCE_REQUIRED")?,
        )?;
        if offset > artifact.size || limit == 0 || limit > 1024 * 1024 {
            return Err("CLIENT_TOOL_ARTIFACT_RANGE_INVALID".into());
        }
        let end = offset.saturating_add(limit as u64).min(artifact.size);
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "SELECT byte_offset,content FROM client_artifact_chunks
             WHERE artifact_ref=?1 AND actor_ptid=?2 AND device_id=?3
               AND byte_offset < ?4 AND byte_offset+length(content) > ?5 ORDER BY byte_offset",
            )
            .map_err(|error| format!("read original tool range: {error}"))?;
        let rows = statement
            .query_map(
                params![
                    artifact.artifact_ref,
                    self.actor_ptid,
                    self.device_id,
                    end,
                    offset
                ],
                |row| Ok((row.get::<_, u64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .map_err(|error| format!("read original tool range: {error}"))?;
        let mut bytes = Vec::with_capacity((end - offset) as usize);
        for row in rows {
            let (start, content) =
                row.map_err(|error| format!("read original tool chunk: {error}"))?;
            let from = offset.saturating_sub(start) as usize;
            let to = (end - start).min(content.len() as u64) as usize;
            if start.saturating_add(from as u64) != offset + bytes.len() as u64 {
                return Err("CLIENT_TOOL_ARTIFACT_INTEGRITY_MISMATCH".into());
            }
            bytes.extend_from_slice(&content[from..to]);
        }
        if bytes.len() as u64 != end - offset {
            return Err("CLIENT_TOOL_ARTIFACT_INTEGRITY_MISMATCH".into());
        }
        Ok(bytes)
    }

    pub fn open_tool_artifact(
        &self,
        artifact: &LocalArtifact,
    ) -> Result<ToolArtifactReader, String> {
        self.read_tool_artifact_range(artifact, artifact.size, 1)?;
        Ok(ToolArtifactReader {
            registry: self.clone(),
            artifact: artifact.clone(),
            offset: 0,
            digest: Sha256::new(),
        })
    }

    pub fn verify_tool_artifact(&self, artifact: &LocalArtifact) -> Result<(), String> {
        let mut reader = self.open_tool_artifact(artifact)?;
        io::copy(&mut reader, &mut io::sink()).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn read_tool_artifact(&self, artifact: &LocalArtifact) -> Result<Vec<u8>, String> {
        let mut bytes = Vec::new();
        self.open_tool_artifact(artifact)?
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        Ok(bytes)
    }
}

pub struct RegistryOutputCapture {
    registry: ResourceRegistry,
    source: ToolArtifactSource,
    streams: Mutex<HashMap<bool, ArtifactWriter>>,
}

impl RegistryOutputCapture {
    pub fn new(registry: ResourceRegistry, source: ToolArtifactSource) -> Self {
        Self {
            registry,
            source,
            streams: Mutex::new(HashMap::new()),
        }
    }
}

impl ToolOutputCapture for RegistryOutputCapture {
    fn resource(
        &self,
        name: &str,
        mime: &str,
        role: ToolArtifactRole,
        bytes: &[u8],
    ) -> Result<Value, String> {
        let mut source = self.source.clone();
        source.role = role as i32;
        let artifact = self
            .registry
            .store_tool_artifact(bytes, name, mime, source)?;
        Ok(json!({
            "client_local_ref": artifact.artifact_ref, "name": artifact.name,
            "sha256": artifact.sha256, "size": artifact.size, "mime_type": artifact.mime_type,
        }))
    }

    fn append(&self, stderr: bool, bytes: &[u8]) -> Result<(), String> {
        let mut streams = self
            .streams
            .lock()
            .map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED")?;
        if !streams.contains_key(&stderr) {
            let mut source = self.source.clone();
            source.role = if stderr {
                ToolArtifactRole::Stderr
            } else {
                ToolArtifactRole::Stdout
            } as i32;
            streams.insert(
                stderr,
                ArtifactWriter::new(
                    &self.registry,
                    if stderr { "stderr.log" } else { "stdout.log" },
                    "text/plain",
                    source,
                )?,
            );
        }
        streams
            .get_mut(&stderr)
            .ok_or("CLIENT_TOOL_OUTPUT_MISSING")?
            .append(bytes)
    }

    fn finish(&self, stderr: bool) -> Result<Option<Value>, String> {
        let writer = self
            .streams
            .lock()
            .map_err(|_| "CLIENT_TOOL_OUTPUT_LOCK_FAILED")?
            .remove(&stderr);
        writer
            .map(|writer| {
                writer.finish().map(|artifact| json!({
            "client_local_ref": artifact.artifact_ref, "name": artifact.name,
            "sha256": artifact.sha256, "size": artifact.size, "mime_type": artifact.mime_type,
        }))
            })
            .transpose()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source() -> ToolArtifactSource {
        ToolArtifactSource {
            conversation_id: "topic".into(),
            turn_id: "turn".into(),
            attempt_id: "attempt".into(),
            tool_call_id: "call".into(),
            device_id: "device".into(),
            capability_session_id: "session".into(),
            request_id: "request".into(),
            fencing_token: 7,
            role: ToolArtifactRole::Output as i32,
        }
    }

    #[test]
    fn retained_versions_survive_restart_and_reject_mutation_or_foreign_reads() {
        let root = std::env::temp_dir().join(format!("pt-tool-original-{}", ulid::Ulid::new()));
        let path = root.join("registry.sqlite");
        let registry = ResourceRegistry::open_test(&path, "ptid:test:one", "device").unwrap();
        let bytes = vec![b'x'; 1_400_001];
        let artifact = registry
            .store_tool_artifact(&bytes, "stdout.log", "text/plain", source())
            .unwrap();
        let reopened = ResourceRegistry::open_test(&path, "ptid:test:one", "device").unwrap();
        reopened.verify_tool_artifact(&artifact).unwrap();
        assert_eq!(reopened.read_tool_artifact(&artifact).unwrap(), bytes);
        assert_eq!(
            reopened
                .read_tool_artifact_range(&artifact, 16_380, 100)
                .unwrap(),
            bytes[16_380..16_480]
        );
        let mut changed = artifact.clone();
        changed.sha256 = "f".repeat(64);
        assert_eq!(
            reopened.register_artifact(&changed).unwrap_err(),
            "CLIENT_ARTIFACT_IMMUTABLE"
        );
        assert!(reopened.read_tool_artifact(&changed).is_err());
        let other = ResourceRegistry::open_test(&path, "ptid:test:two", "device").unwrap();
        assert!(other.read_tool_artifact_range(&artifact, 0, 100).is_err());
        assert!(reopened
            .read_tool_artifact_range(&artifact, artifact.size + 1, 1)
            .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn streamed_read_checks_original_digest_and_bounds_each_read() {
        let root = std::env::temp_dir().join(format!("pt-stream-original-{}", ulid::Ulid::new()));
        let registry =
            ResourceRegistry::open_test(&root.join("registry.sqlite"), "ptid:test:one", "device")
                .unwrap();
        let artifact = registry
            .store_tool_artifact(&vec![b'z'; 1_400_001], "stdout.log", "text/plain", source())
            .unwrap();
        let mut reader = registry.open_tool_artifact(&artifact).unwrap();
        let mut buffer = vec![0; 1_000_000];
        let mut total = 0;
        loop {
            let count = reader.read(&mut buffer).unwrap();
            if count == 0 {
                break;
            }
            assert!(count <= 64 * 1024);
            assert!(buffer[..count].iter().all(|byte| *byte == b'z'));
            total += count;
        }
        assert_eq!(total, 1_400_001);
        registry.connection().unwrap().execute(
            "UPDATE client_artifact_chunks SET content=?1 WHERE artifact_ref=?2 AND byte_offset=0",
            params![vec![b'q'; 16_384], artifact.artifact_ref],
        ).unwrap();
        assert!(registry
            .verify_tool_artifact(&artifact)
            .unwrap_err()
            .contains("INTEGRITY_MISMATCH"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_writer_process() {
        let Some(path) = std::env::var_os("PT_INTERRUPTED_TOOL_TEST_DB") else {
            return;
        };
        let registry =
            ResourceRegistry::open_test(std::path::Path::new(&path), "ptid:test:one", "device")
                .unwrap();
        let mut writer =
            ArtifactWriter::new(&registry, "stdout.log", "text/plain", source()).unwrap();
        for _ in 0..90 {
            writer.append(&vec![b'x'; 16_384]).unwrap();
        }
        // Exit the real process without destructor or terminal receipt.
        std::process::exit(19);
    }

    #[test]
    fn receipt_recovery_publishes_exact_interrupted_bytes_and_preserves_other_requests() {
        let root = std::env::temp_dir().join(format!("pt-crashed-original-{}", ulid::Ulid::new()));
        let path = root.join("registry.sqlite");
        let registry = ResourceRegistry::open_test(&path, "ptid:test:one", "device").unwrap();
        let mut sibling = source();
        sibling.request_id = "other-request".into();
        let mut active =
            ArtifactWriter::new(&registry, "stderr.log", "text/plain", sibling.clone()).unwrap();
        active.append(b"still running").unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("--exact")
            .arg("resource_registry::retained::tests::interrupted_writer_process")
            .env("PT_INTERRUPTED_TOOL_TEST_DB", &path)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(19));
        let reopened = ResourceRegistry::open_test(&path, "ptid:test:one", "device").unwrap();
        let artifacts = reopened.recover_tool_artifacts(&source()).unwrap();
        assert_eq!(artifacts.len(), 1);
        assert_eq!(artifacts[0].size, 90 * 16_384);
        assert_eq!(
            reopened.read_tool_artifact(&artifacts[0]).unwrap(),
            vec![b'x'; 90 * 16_384]
        );
        assert_eq!(
            reopened.recover_tool_artifacts(&source()).unwrap(),
            artifacts
        );
        assert!(reopened
            .resolve_artifact(&active.artifact.artifact_ref)
            .is_err());
        let sibling_artifact = active.finish().unwrap();
        assert_eq!(
            reopened.read_tool_artifact(&sibling_artifact).unwrap(),
            b"still running"
        );
        assert_eq!(
            reopened.recover_tool_artifacts(&sibling).unwrap(),
            vec![sibling_artifact]
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
