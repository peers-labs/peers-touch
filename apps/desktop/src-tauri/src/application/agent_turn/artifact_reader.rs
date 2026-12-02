use sha2::{Digest, Sha256};
use std::io::{self, Read, Write};
use std::path::Path;

/// EOF is published only after exact original length and digest verification.
pub(super) struct ArtifactReader {
    reader: Box<dyn Read + Send>,
    size: u64,
    checksum: String,
    read: u64,
    digest: Sha256,
    verified: bool,
}

impl ArtifactReader {
    pub fn new(reader: Box<dyn Read + Send>, size: u64, checksum: String) -> Self {
        Self { reader, size, checksum, read: 0, digest: Sha256::new(), verified: false }
    }
}

impl Read for ArtifactReader {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        if output.is_empty() || self.verified { return Ok(0); }
        let cap = output.len().min(64 * 1024);
        let count = self.reader.read(&mut output[..cap])?;
        if count == 0 {
            if self.read != self.size || hex::encode(self.digest.clone().finalize()) != self.checksum {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "ARTIFACT_ORIGINAL_INTEGRITY_MISMATCH"));
            }
            self.verified = true;
            return Ok(0);
        }
        self.read = self.read.checked_add(count as u64)
            .filter(|read| *read <= self.size)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "ARTIFACT_ORIGINAL_SIZE_MISMATCH"))?;
        self.digest.update(&output[..count]);
        Ok(count)
    }
}

pub(super) fn save_original(
    mut reader: Box<dyn Read + Send>,
    path: &Path,
    check: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    let directory = path.parent().ok_or("Artifact destination directory is unavailable")?;
    let temporary = directory.join(format!(".peers-artifact-{}.tmp", ulid::Ulid::new()));
    let mut created = false;
    let result = (|| {
        check()?;
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|error| error.to_string())?;
        created = true;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            check()?;
            let count = reader.read(&mut buffer).map_err(|error| error.to_string())?;
            if count == 0 { break; }
            file.write_all(&buffer[..count]).map_err(|error| error.to_string())?;
        }
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        check()?;
        std::fs::rename(&temporary, path).map_err(|error| error.to_string())
    })();
    if result.is_err() && created { let _ = std::fs::remove_file(&temporary); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn verified_stream_rejects_changed_truncated_and_extended_originals() {
        let original = b"exact original";
        let hash = hex::encode(Sha256::digest(original));
        for bytes in [original.to_vec(), b"changed".to_vec(), b"exact original extra".to_vec()] {
            let expected = bytes == original;
            let mut reader = ArtifactReader::new(Box::new(Cursor::new(bytes)), original.len() as u64, hash.clone());
            let mut output = Vec::new();
            assert_eq!(reader.read_to_end(&mut output).is_ok(), expected);
        }
    }

    #[test]
    fn failed_stream_does_not_replace_existing_destination() {
        let directory = std::env::temp_dir().join(format!("artifact-save-{}", ulid::Ulid::new()));
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("original.txt");
        std::fs::write(&path, b"existing original").unwrap();
        let reader = ArtifactReader::new(Box::new(Cursor::new(b"changed".to_vec())), 7, "0".repeat(64));
        assert!(save_original(Box::new(reader), &path, || Ok(())).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"existing original");
        assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 1);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
