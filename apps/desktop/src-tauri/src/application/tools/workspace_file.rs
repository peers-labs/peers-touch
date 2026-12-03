use super::ToolError;
use cap_std::fs::{Dir, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static STAGING_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// All mutation I/O is relative to the granted root's directory handle.
/// Checking an ambient path and then calling create_dir_all/write on that
/// path would let a concurrent symlink replacement escape the grant.
pub(super) struct WorkspaceFile {
    parent: Dir,
    name: String,
    locator: PathBuf,
}

impl WorkspaceFile {
    pub(super) fn prepare(
        canonical_root: &Path,
        relative: &str,
        create_parents: bool,
    ) -> Result<Self, ToolError> {
        let path = Path::new(relative);
        if relative.is_empty()
            || relative.contains('\\')
            || relative.split('/').any(|part| matches!(part, "." | ".."))
            || path
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
            || relative.ends_with('/')
        {
            return Err(ToolError::outside_root(
                "use a workspace-relative file path without . or .. segments",
            ));
        }
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| ToolError::execution_failed("path must reference a UTF-8 file name"))?
            .to_string();
        let root = Dir::open_ambient_dir(canonical_root, cap_std::ambient_authority())
            .map_err(|error| io_failure("open approved workspace", relative, error))?;
        let parent_path = path.parent().unwrap_or(Path::new(""));
        // Deny existing symlinks, including dangling links. The capability
        // library also enforces containment during I/O if a link races this
        // check; this loop is policy, not the containment mechanism.
        let mut prefix = PathBuf::new();
        for part in parent_path.components() {
            prefix.push(part.as_os_str());
            match root.symlink_metadata(&prefix) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err(ToolError::outside_root(format!(
                        "parent of '{relative}' is a symbolic link; choose a real workspace directory"
                    )));
                }
                Ok(metadata) if !metadata.is_dir() => {
                    return Err(ToolError::execution_failed(format!(
                        "parent '{}' is a file; choose another directory",
                        prefix.display()
                    )));
                }
                Ok(_) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound && create_parents => break,
                Err(error) => return Err(io_failure("resolve parent directory", relative, error)),
            }
        }
        if create_parents && !parent_path.as_os_str().is_empty() {
            root.create_dir_all(parent_path)
                .map_err(|error| io_failure("create parent directories", relative, error))?;
        }
        let parent = if parent_path.as_os_str().is_empty() {
            root
        } else {
            root.open_dir(parent_path)
                .map_err(|error| io_failure("open parent directory", relative, error))?
        };
        let file = Self {
            parent,
            name,
            locator: canonical_root.join(path),
        };
        file.validate_target()?;
        Ok(file)
    }

    pub(super) fn locator(&self) -> &Path {
        &self.locator
    }

    fn validate_target(&self) -> Result<bool, ToolError> {
        match self.parent.symlink_metadata(&self.name) {
            Ok(metadata) if metadata.file_type().is_symlink() => Err(ToolError::outside_root(
                "target is a symbolic link; write to a real workspace file",
            )),
            Ok(metadata) if !metadata.is_file() => Err(ToolError::execution_failed(
                "target is not a regular file; choose a file path",
            )),
            Ok(_) => Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(io_failure("inspect target", &self.name, error)),
        }
    }

    pub(super) fn previous_bytes(&self) -> Result<Option<Vec<u8>>, ToolError> {
        self.bounded_bytes(8 * 1024 * 1024)
    }

    pub(super) fn bounded_bytes(&self, maximum: usize) -> Result<Option<Vec<u8>>, ToolError> {
        if !self.validate_target()? {
            return Ok(None);
        }
        let file = self
            .parent
            .open(&self.name)
            .map_err(|error| io_failure("open existing file", &self.name, error))?;
        let mut bytes = Vec::new();
        file.take(maximum as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| io_failure("read existing file", &self.name, error))?;
        if bytes.len() > maximum {
            return Err(ToolError::execution_failed(format!(
                "file '{}' exceeds the {maximum} byte input limit",
                self.name
            )));
        }
        Ok(Some(bytes))
    }

    /// Revalidate every original after the entire patch has been prepared.
    /// This detects changed bases; replacement remains atomic per file only.
    pub(super) fn validate_original(&self, expected: Option<&[u8]>) -> Result<(), ToolError> {
        let current = self.previous_bytes()?;
        if current.as_deref() != expected {
            return Err(ToolError::execution_failed(format!(
                "patch conflict: '{}' changed since preparation",
                self.locator.display()
            )));
        }
        Ok(())
    }

    pub(super) fn replace(&self, bytes: &[u8]) -> Result<(), ToolError> {
        self.validate_target()?;
        let staging = format!(
            ".pt-write-{}-{}.tmp",
            std::process::id(),
            STAGING_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        );
        let mut staged = self
            .parent
            .open_with(&staging, OpenOptions::new().write(true).create_new(true))
            .map_err(|error| io_failure("create exclusive staging file", &self.name, error))?;
        let result = (|| {
            staged.write_all(bytes)?;
            staged.sync_all()?;
            self.parent.rename(&staging, &self.parent, &self.name)
        })();
        drop(staged);
        if let Err(error) = result {
            let _ = self.parent.remove_file(&staging);
            return Err(io_failure("replace file", &self.name, error));
        }
        Ok(())
    }
}

fn io_failure(action: &str, path: &str, error: io::Error) -> ToolError {
    ToolError::execution_failed(format!("cannot {action} for '{path}': {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn root() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "pt-workspace-file-{}-{}",
            std::process::id(),
            STAGING_SEQUENCE.fetch_add(1, Ordering::Relaxed),
        ));
        fs::create_dir(&path).unwrap();
        path.canonicalize().unwrap()
    }

    #[test]
    fn creates_nested_parents_and_replaces_original_bytes() {
        let root = root();
        let file = WorkspaceFile::prepare(&root, "new/deep/result.txt", true).unwrap();
        assert_eq!(file.previous_bytes().unwrap(), None);
        file.replace(b"hello\n").unwrap();
        assert_eq!(file.previous_bytes().unwrap(), Some(b"hello\n".to_vec()));
        file.replace(b"replacement").unwrap();
        assert_eq!(
            fs::read(root.join("new/deep/result.txt")).unwrap(),
            b"replacement"
        );
        assert_eq!(fs::read_dir(root.join("new/deep")).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_traversal_absolute_paths_and_file_parents() {
        let root = root();
        for path in [
            "../escape",
            "one/../escape",
            "one/./escape",
            "/tmp/escape",
            "one\\escape",
            "dir/",
        ] {
            assert!(WorkspaceFile::prepare(&root, path, true).is_err(), "{path}");
        }
        fs::write(root.join("parent"), "file").unwrap();
        let error = WorkspaceFile::prepare(&root, "parent/child", true)
            .err()
            .unwrap();
        assert!(error.message.contains("parent"));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn edit_does_not_create_missing_parent() {
        let root = root();
        assert!(WorkspaceFile::prepare(&root, "missing/file", false).is_err());
        assert!(!root.join("missing").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rejects_parent_leaf_and_dangling_symlinks() {
        use std::os::unix::fs::symlink;
        let root = root();
        let outside = self::root();
        fs::write(outside.join("keep"), "original").unwrap();
        symlink(&outside, root.join("parent")).unwrap();
        symlink(outside.join("keep"), root.join("leaf")).unwrap();
        symlink(outside.join("missing"), root.join("dangling")).unwrap();
        for path in ["parent/new/file", "leaf", "dangling"] {
            let error = WorkspaceFile::prepare(&root, path, true).err().unwrap();
            assert_eq!(error.code, "CLIENT_CAPABILITY_PATH_OUTSIDE_ROOT");
        }
        assert!(!outside.join("new").exists());
        assert_eq!(fs::read(outside.join("keep")).unwrap(), b"original");
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn ancestor_replacement_cannot_redirect_an_open_mutation() {
        use std::os::unix::fs::symlink;
        let root = root();
        let outside = self::root();
        let file = WorkspaceFile::prepare(&root, "parent/file", true).unwrap();
        fs::rename(root.join("parent"), root.join("original-parent")).unwrap();
        symlink(&outside, root.join("parent")).unwrap();
        file.replace(b"scoped bytes").unwrap();
        assert!(!outside.join("file").exists());
        assert_eq!(
            fs::read(root.join("original-parent/file")).unwrap(),
            b"scoped bytes"
        );
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }
}
